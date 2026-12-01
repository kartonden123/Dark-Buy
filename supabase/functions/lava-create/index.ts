// Supabase Edge Function: lava-create
// Creates a Lava Business invoice for wallet top-up.
// Required secrets (supabase secrets set):
//   LAVA_SHOP_ID, LAVA_SECRET_KEY
// Lava docs: https://dev.lava.ru/ — POST https://api.lava.ru/business/invoice/create
// Signature header = HMAC-SHA256(jsonBody, LAVA_SECRET_KEY)
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const SITE = 'https://kartonden123.github.io/Dark-Buy/'

async function hmacHex(key: string, msg: string): Promise<string> {
  const enc = new TextEncoder()
  const k = await crypto.subtle.importKey('raw', enc.encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const sig = await crypto.subtle.sign('HMAC', k, enc.encode(msg))
  return Array.from(new Uint8Array(sig)).map(b => b.toString(16).padStart(2, '0')).join('')
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok')
  if (req.method !== 'POST') return json({ error: 'method' }, 405)

  const auth = req.headers.get('Authorization') ?? ''
  const supa = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: auth } },
  })
  const { data: { user } } = await supa.auth.getUser()
  if (!user) return json({ error: 'unauthorized' }, 401)

  const body = await req.json().catch(() => null)
  const amount = Math.floor(Number(body?.amount))
  if (!amount || amount < 50 || amount > 15000) return json({ error: 'сумма: 50–15000 ₽' }, 400)

  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
  const { data: prof } = await admin.from('db_profiles').select('nick').eq('user_id', user.id).maybeSingle()
  if (!prof) return json({ error: 'нет профиля' }, 400)
  const nick = prof.nick as string

  const orderId = 'topup-' + crypto.randomUUID()
  await admin.from('db_topups').insert({ order_id: orderId, nick, amount, status: 'pending' })

  const payload = {
    shopId: Deno.env.get('LAVA_SHOP_ID')!,
    sum: amount,
    orderId,
    hookUrl: `${Deno.env.get('SUPABASE_URL')}/functions/v1/lava-webhook`,
    successUrl: SITE,
    failUrl: SITE,
    comment: 'пополнение Dark Buy · ' + nick,
  }
  const raw = JSON.stringify(payload)
  const sign = await hmacHex(Deno.env.get('LAVA_SECRET_KEY')!, raw)

  const res = await fetch('https://api.lava.ru/business/invoice/create', {
    method: 'POST',
    headers: {
      'Accept': 'application/json',
      'Content-Type': 'application/json',
      'Signature': sign,
    },
    body: raw,
  })
  const data = await res.json().catch(() => null)
  if (!res.ok || !data || data.status !== 200 || !data.data || !data.data.url) {
    await admin.from('db_topups').update({ status: 'create-failed' }).eq('order_id', orderId)
    return json({ error: (data && data.message) || 'lava error' }, 502)
  }
  return json({ url: data.data.url, invoiceId: data.data.invoiceId })
})
