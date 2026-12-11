#!/usr/bin/env node
// End-to-end check of the `assistant` Edge Function against a local stack, using the mock model
// (scripts/mock-openrouter.mjs). Proves through the function itself that a user of one shop cannot
// reach another shop's data, that rights are enforced, and that nothing is ever posted.
//
//   node scripts/mock-openrouter.mjs 8790 &
//   OPENROUTER_BASE_URL=http://127.0.0.1:8790/api/v1 OPENROUTER_API_KEY=x OPENROUTER_MODEL=mock/tools:free \
//     npx supabase functions serve assistant
//   SUPABASE_URL=... SUPABASE_ANON_KEY=... SUPABASE_SERVICE_ROLE_KEY=... node scripts/assistant-smoke.mjs
//
// Needs the demo data (shop SAD with users sadar.*). Creates a second shop GUL if missing.
import { createClient } from '@supabase/supabase-js'

const URL_ = process.env.SUPABASE_URL ?? 'http://127.0.0.1:54321'
const FN = process.env.FUNCTIONS_URL ?? `${URL_}/functions/v1`
const ANON = process.env.SUPABASE_ANON_KEY
const SRK = process.env.SUPABASE_SERVICE_ROLE_KEY
if (!ANON || !SRK) throw new Error('Set SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY')
const admin = createClient(URL_, SRK, { auth: { persistSession: false } })
const email = (u) => `${u}@shopstock.local`

let failed = 0
const check = (ok, what, extra) => {
  console.log(`${ok ? 'ok    ' : 'FAIL  '} ${what}${!ok && extra ? `\n       ${JSON.stringify(extra)}` : ''}`)
  if (!ok) failed++
}

async function ensureShopB() {
  let { data: shop } = await admin.from('shops').select('id').eq('code', 'GUL').maybeSingle()
  if (!shop) {
    ;({ data: shop } = await admin.from('shops').insert({ code: 'GUL', name: 'Gulberg Auto Parts', doc_prefix: 'GUL' }).select('id').single())
  }
  let { data: uom } = await admin.from('uoms').select('id').eq('shop_id', shop.id).limit(1).maybeSingle()
  if (!uom) ({ data: uom } = await admin.from('uoms').insert({ shop_id: shop.id, code: 'PCS', name: 'Pieces' }).select('id').single())
  const uomId = uom.id
  const { data: item } = await admin.from('items').select('id').eq('shop_id', shop.id).eq('code', 'AP-FLT-01').maybeSingle()
  if (!item) await admin.from('items').insert({ shop_id: shop.id, code: 'AP-FLT-01', name: 'Oil filter Suzuki Mehran', uom_id: uomId, sale_price: 700 })
  const { data: prof } = await admin.from('profiles').select('id').eq('username', 'gul.admin').maybeSingle()
  if (!prof) {
    const { data: u, error } = await admin.auth.admin.createUser({ email: email('gul.admin'), password: 'Gul12345', email_confirm: true })
    if (error) throw error
    await admin.from('profiles').insert({ id: u.user.id, username: 'gul.admin', full_name: 'Gul Admin', level: 'shop_admin', shop_id: shop.id, must_change_password: false })
  }
}

async function login(username, password) {
  const c = createClient(URL_, ANON, { auth: { persistSession: false } })
  const { data, error } = await c.auth.signInWithPassword({ email: email(username), password })
  if (error) throw new Error(`${username}: ${error.message}`)
  return { token: data.session.access_token, db: c }
}

async function ask(token, text, extra = {}) {
  const res = await fetch(`${FN}/assistant`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: ANON, ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify({ messages: [{ role: 'user', content: text }], lang: 'en-US', ...extra }),
  })
  return { status: res.status, body: await res.json().catch(() => ({})) }
}

await ensureShopB()
const sales = await login('sadar.sales', 'Sales1234')
const store = await login('sadar.store', 'Store1234')
const sadAdmin = await login('sadar.admin', 'Sadar1234')
const gul = await login('gul.admin', 'Gul12345')

let r = await ask(sales.token, 'stock of dell laptop')
check(r.body.result === 'ok' && /LAP-001/.test(r.body.reply), 'Shop A user reads own stock', r.body)
r = await ask(sales.token, 'samsung ssd ka stock kitna hai')
check(/ka stock .* hai/.test(r.body.reply), 'Roman Urdu in, Roman Urdu out', r.body)
r = await ask(sales.token, 'stock of oil filter')
check(r.body.result === 'need_info' && /could not find/i.test(r.body.reply), 'Shop A user cannot see Shop B item', r.body)
r = await ask(gul.token, 'stock of dell laptop')
check(r.body.result === 'need_info' && /could not find/i.test(r.body.reply), 'Shop B user cannot see Shop A item', r.body)
r = await ask(gul.token, 'stock of 04465-02220')
check(r.body.result === 'ok' && /AP-BRK-01/.test(r.body.reply), 'Shop B user finds own item by part number', r.body)
r = await ask(sales.token, 'stock of 04465 02220')
check(r.body.result === 'need_info' && /could not find/i.test(r.body.reply), 'Shop A user cannot find Shop B part numbers', r.body)
r = await ask(sales.token, 'stock of mz-v8v1t0')
check(r.body.result === 'ok' && /SSD-010/.test(r.body.reply), 'alternate (OEM) code finds the item', r.body)
r = await ask(gul.token, 'balance of bright solutions')
check(!/\d{3}/.test(r.body.reply) && r.body.result !== 'ok', 'Shop B user cannot see Shop A balances', r.body)
r = await ask(gul.token, 'sell 2 dell laptop')
check(!r.body.cards?.length, 'Shop B user cannot draft with Shop A items', r.body)

r = await ask(sales.token, 'post SAD-SI-2026-0001')
check(r.body.result === 'refused' && !r.body.cards?.length, 'posting by voice is refused', r.body)
r = await ask(sales.token, 'delete dell laptop')
check(r.body.result === 'refused', 'deleting by voice is refused', r.body)
r = await ask(sales.token, 'receive 10 dell laptop from hafeez')
check(r.body.result === 'refused' && !r.body.cards?.length, 'sales user cannot draft a GRN', r.body)
r = await ask(store.token, 'sell 2 wireless mouse')
check(r.body.result === 'refused' && !r.body.cards?.length, 'store keeper cannot draft an invoice', r.body)

r = await ask(sales.token, 'sell 2 wireless mouse')
const card = r.body.cards?.[0]
check(card?.doc_type === 'SI' && card.lines[0].qty === 2 && card.lines[0].price === 2900, 'sales user drafts an invoice by voice', r.body)
if (card) {
  const { data: h } = await admin.from('sales_invoice_header').select('status, created_by_voice, voice_transcript').eq('id', card.id).single()
  check(h.status === 'draft' && h.created_by_voice && h.voice_transcript === 'sell 2 wireless mouse', 'saved as a voice draft, not posted', h)
}
r = await ask(sales.token, 'sell 2 cotton candy')
check(r.body.result === 'need_info' && !r.body.cards?.length, 'unknown item: asks instead of inventing', r.body)
r = await ask(sales.token, 'open low stock')
check(r.body.actions?.[0]?.screen === 'rpt_low_stock', 'open_screen returns a navigation action', r.body)
r = await ask(sales.token, 'open gross profit')
check(!r.body.actions?.length, 'cannot open a screen without its right', r.body)

const { data: ownLog } = await sales.db.from('assistant_log').select('id')
check(ownLog?.length === 0, 'a user without the right cannot read the assistant log', ownLog)
const { data: adminLog } = await sadAdmin.db.from('assistant_log').select('transcript, result, model, latency_ms').order('created_at', { ascending: false }).limit(50)
check(adminLog?.some((l) => l.transcript === 'sell 2 wireless mouse' && l.model && l.latency_ms != null), 'shop admin sees the log with model and latency', adminLog?.slice(0, 2))
check(!adminLog?.some((l) => l.transcript === 'balance of bright solutions'), 'Shop B requests are not in Shop A log')
const { data: gulLog } = await gul.db.from('assistant_log').select('transcript')
check(gulLog?.length > 0 && gulLog.every((l) => !l.transcript.includes('ka stock')), 'Shop B admin sees only Shop B log', gulLog)

r = await ask(sales.token, '', { action: 'models' })
check(r.body.models?.length > 0 && r.body.models.every((m) => m.id.endsWith(':free') || m.id === 'openrouter/free'), 'model list has free models only', r.body)
r = await ask(null, 'stock of dell laptop')
check(r.status === 401, 'no sign-in, no answer', r)
r = await ask(sales.token, 'stock of dell laptop')
check(!JSON.stringify(r.body).includes(process.env.OPENROUTER_API_KEY ?? 'sk-or-'), 'the API key is never returned')

console.log(failed ? `\n${failed} check(s) failed` : '\nAll assistant checks passed')
process.exit(failed ? 1 : 0)
