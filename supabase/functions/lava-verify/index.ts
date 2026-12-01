// Supabase Edge Function: lava-verify
// Verifies a lava.top invoice after the buyer returns to the site, credits the balance exactly once.
// Required secrets: LAVA_API_KEY
// lava.top API: GET https://gate.lava.top/api/v1/invoices/{id} (header X-Api-Key)
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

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
  if (!apiKey) return json({ error: 'Lava ещё настраивается' }, 503)

  const body = await req.json().catch(() => null)
  const invoiceId = String(body?.invoiceId ?? '')
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(invoiceId)) {
    return json({ error: 'bad invoiceId' }, 400)
  }

  const res = await fetch('https://gate.lava.top/api/v1/invoices/' + invoiceId, {
    headers: { 'X-Api-Key': apiKey, 'Accept': 'application/json' },
  })
  const inv = await res.json().catch(() => null)
  if (!res.ok || !inv) return json({ error: 'ошибка Lava ' + res.status }, 502)
  if (inv.status !== 'COMPLETED') return json({ paid: false, status: inv.status ?? null })

  if (inv.buyer?.email && user.email &&
      String(inv.buyer.email).toLowerCase() !== String(user.email).toLowerCase()) {
    return json({ error: 'это не твой счёт' }, 403)
  }

  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
  const { data: prof } = await admin.from('db_profiles').select('nick,balance').eq('user_id', user.id).maybeSingle()
  if (!prof) return json({ error: 'нет профиля' }, 400)
  const nick = prof.nick as string

  const amount = Math.round(Number(inv.receipt?.amount ?? 0))
  if (!amount || amount <= 0 || amount > 15000) return json({ error: 'некорректная сумма' }, 400)

  const { data: row } = await admin.from('db_topups')
    .select('order_id,nick,status').eq('order_id', invoiceId).maybeSingle()
  if (row && row.nick !== nick) return json({ error: 'это не твой счёт' }, 403)
  if (row && row.status !== 'pending') return json({ paid: true, credited: false })

  const { data: won } = await admin.from('db_topups')
    .update({ status: 'paid' }).eq('order_id', invoiceId).eq('status', 'pending').select()
  if (!row || (won && won.length === 1)) {
    const nb = (prof.balance ?? 0) + amount
    await admin.from('db_profiles').update({ balance: nb }).eq('user_id', user.id)
    await admin.from('db_txns').insert({ nick, label: 'пополнение · Lava', val: amount })
    return json({ paid: true, credited: true, balance: nb })
  }
  return json({ paid: true, credited: false })
})
