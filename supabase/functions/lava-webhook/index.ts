// Supabase Edge Function: lava-webhook
// Receives Lava Business payment webhooks, verifies signature,
// credits the user's platform balance exactly once.
// Required secrets (supabase secrets set):
//   LAVA_WEBHOOK_SECRET  (in Lava dashboard: "дополнительный ключ")
// Lava docs: https://dev.lava.ru/business-webhook
// Header Signature = HMAC-SHA256(rawBody, additionalKey)
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

async function hmacHex(key: string, msg: string): Promise<string> {
  const enc = new TextEncoder()
  const k = await crypto.subtle.importKey('raw', enc.encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const sig = await crypto.subtle.sign('HMAC', k, enc.encode(msg))
  return Array.from(new Uint8Array(sig)).map(b => b.toString(16).padStart(2, '0')).join('')
}

Deno.serve(async (req) => {
  if (req.method === 'GET' || req.method === 'HEAD') return new Response('ok')
  if (req.method !== 'POST') return new Response('method', { status: 405 })

  const raw = await req.text()
  const sig = req.headers.get('Signature') ?? ''
  const calc = await hmacHex(Deno.env.get('LAVA_WEBHOOK_SECRET')!, raw)
  if (calc !== sig.toLowerCase()) return new Response('bad signature', { status: 403 })

  let ev: { orderId?: string; status?: string } = {}
  try { ev = JSON.parse(raw) } catch { return new Response('bad json', { status: 400 }) }
  if (!ev.orderId || ev.status !== 'success') return new Response('ok')

  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)

  const { data: t } = await admin.from('db_topups').select('*').eq('order_id', ev.orderId).maybeSingle()
  if (!t || t.status === 'paid') return new Response('ok')

  await admin.from('db_topups').update({ status: 'paid' }).eq('order_id', ev.orderId)

  const { data: prof } = await admin.from('db_profiles').select('balance').eq('nick', t.nick).maybeSingle()
  if (prof) {
    await admin.from('db_profiles').update({ balance: (prof.balance || 0) + t.amount }).eq('nick', t.nick)
  }
  await admin.from('db_txns').insert({ nick: t.nick, label: 'пополнение · Lava', val: t.amount })

  return new Response('ok')
})
