// Supabase Edge Function: lava-create
// Creates a lava.top invoice (dynamic-price product) for wallet top-up.
// Required secrets (supabase secrets set): LAVA_API_KEY, LAVA_OFFER_ID
// lava.top API: POST https://gate.lava.top/api/v3/invoice (header X-Api-Key)
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const SITE = 'https://kartonden123.github.io/Dark-Buy/'
const ALLOW = ['https://darkbuy-six.vercel.app/', 'https://kartonden123.github.io/Dark-Buy/']

function norm(u: unknown): string | null {
  if (typeof u !== 'string') return null
  try {
    const x = new URL(u)
    return x.origin + (x.pathname.endsWith('/') ? x.pathname : x.pathname + '/')
  } catch {
    return null
  }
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

  const apiKey = Deno.env.get('LAVA_API_KEY')
  const offerId = Deno.env.get('LAVA_OFFER_ID')
  if (!apiKey || !offerId) return json({ error: 'Lava ещё настраивается' }, 503)

  const body = await req.json().catch(() => null)
  const amount = Math.floor(Number(body?.amount))
  if (!amount || amount < 10 || amount > 15000) return json({ error: 'сумма: 10–15000 ₽' }, 400)

  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
  const { data: prof } = await admin.from('db_profiles').select('nick').eq('user_id', user.id).maybeSingle()
  if (!prof) return json({ error: 'нет профиля' }, 400)
  const nick = prof.nick as string

  const back = norm(body?.origin)
  const retUrl = back && ALLOW.indexOf(back) >= 0 ? back : SITE

  const res = await fetch('https://gate.lava.top/api/v3/invoice', {
    method: 'POST',
    headers: {
      'X-Api-Key': apiKey,
      'Content-Type': 'application/json',
      'Accept': 'application/json',
    },
    body: JSON.stringify({
      email: user.email ?? 'topup@darkbuy.app',
      offerId,
      currency: 'RUB',
      amount,
      successful_return_url: retUrl,
      failure_return_url: retUrl,
      cancel_return_url: retUrl,
    }),
  })
  const data = await res.json().catch(() => null)
  if (!res.ok || !data || !data.id || !data.paymentUrl) {
    return json({ error: (data && (data.error || data.message)) || ('ошибка Lava ' + res.status) }, 502)
  }

  await admin.from('db_topups').insert({ order_id: data.id, nick, amount, status: 'pending' })
  return json({ url: data.paymentUrl, invoiceId: data.id })
})
