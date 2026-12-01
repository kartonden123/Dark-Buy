// Supabase Edge Function: lava-webhook
// Receives lava.top payment webhooks (auth: X-Api-Key header) and credits pending top-ups exactly once.
// Required secrets: LAVA_API_KEY, LAVA_OFFER_ID
// Webhook payload: {eventType, product:{id,title}, buyer:{email}, contractId, amount, currency, timestamp, status}
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ error: 'method' }, 405)

  const apiKey = Deno.env.get('LAVA_API_KEY')
  const offerId = Deno.env.get('LAVA_OFFER_ID')
  if (!apiKey) return json({ error: 'not configured' }, 503)

  if ((req.headers.get('X-Api-Key') ?? '') !== apiKey) return json({ error: 'unauthorized' }, 401)

  const payload = await req.json().catch(() => null)
  if (!payload || payload.eventType !== 'payment.success') return json({ ok: true })
  if (offerId && payload.product?.id && payload.product.id !== offerId) return json({ ok: true })

  const amount = Math.round(Number(payload.amount))
  const email = String(payload.buyer?.email ?? '').toLowerCase()
  if (!amount || amount <= 0 || !email) return json({ ok: true })

  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)

  let userId: string | null = null
  for (let page = 1; page <= 10; page++) {
    const { data: list } = await admin.auth.admin.listUsers({ page, perPage: 500 })
    const users = list?.users ?? []
    const found = users.find((u) => (u.email ?? '').toLowerCase() === email)
    if (found) {
      userId = found.id
      break
    }
    if (users.length < 500) break
  }
  if (!userId) return json({ ok: true })

  const { data: prof } = await admin.from('db_profiles').select('nick,balance').eq('user_id', userId).maybeSingle()
  if (!prof) return json({ ok: true })
  const nick = prof.nick as string

  const { data: pending } = await admin.from('db_topups')
    .select('order_id').eq('nick', nick).eq('amount', amount).eq('status', 'pending')
    .order('created_at', { ascending: true }).limit(1)
  const row = pending && pending[0]
  if (!row) return json({ ok: true })

  const { data: won } = await admin.from('db_topups')
    .update({ status: 'paid' }).eq('order_id', row.order_id).eq('status', 'pending').select()
  if (!won || won.length !== 1) return json({ ok: true })

  const nb = (prof.balance ?? 0) + amount
  await admin.from('db_profiles').update({ balance: nb }).eq('user_id', userId)
  await admin.from('db_txns').insert({ nick, label: 'пополнение · Lava', val: amount })
  return json({ ok: true })
})
