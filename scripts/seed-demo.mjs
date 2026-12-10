#!/usr/bin/env node
// Demo data: 1 Super Admin, 2 shops, 3 godowns with racks, 20 items, 5 suppliers, 5 customers,
// 1 Shop Admin + 3 users per shop, and sample transactions (posted, drafts, a voice draft,
// returns, transfers, adjustments, payments, receipts). Dates are relative to today.
//
//   SUPABASE_URL=http://127.0.0.1:54321 SUPABASE_ANON_KEY=... SUPABASE_SERVICE_ROLE_KEY=... node scripts/seed-demo.mjs
//
// Demo passwords are printed at the end. Never run this against a production project.
import { createClient } from '@supabase/supabase-js'

const URL_ = process.env.SUPABASE_URL ?? 'http://127.0.0.1:54321'
const ANON = process.env.SUPABASE_ANON_KEY
const SRK = process.env.SUPABASE_SERVICE_ROLE_KEY
if (!ANON || !SRK) {
  console.error('Set SUPABASE_URL, SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY')
  process.exit(1)
}
const admin = createClient(URL_, SRK, { auth: { persistSession: false } })
const ok = (r, what = '') => {
  if (r.error) throw new Error(`${what} ${r.error.message ?? JSON.stringify(r.error)}`)
  return r.data
}
const day = (k) => new Date(Date.now() - k * 86400000).toISOString().slice(0, 10)

if ((ok(await admin.from('shops').select('id').in('code', ['SAD', 'GUL']))).length) {
  console.error('Demo shops SAD/GUL already exist. Reset the database first (npx supabase db reset).')
  process.exit(1)
}

async function user(username, password, full_name, level, shop_id = null, roleName = null) {
  const role_id = roleName ? ok(await admin.from('roles').select('id').eq('shop_id', shop_id).eq('name', roleName).single()).id : null
  const u = ok(await admin.auth.admin.createUser({ email: `${username}@shopstock.local`, password, email_confirm: true, user_metadata: { username } }), username)
  ok(await admin.from('profiles').insert({ id: u.user.id, username, full_name, level, shop_id, role_id, must_change_password: false }), username)
  return u.user.id
}

async function signIn(username, password) {
  const c = createClient(URL_, ANON, { auth: { persistSession: false } })
  ok(await c.auth.signInWithPassword({ email: `${username}@shopstock.local`, password }), username)
  return c
}

const USERS = []
await user('owner', 'Owner1234', 'System Owner', 'super_admin')
USERS.push(['owner', 'Owner1234', 'Super Admin'])

/** Creates one shop with its masters and users; returns ids by code. */
async function shopWithMasters(def) {
  const shop = ok(await admin.from('shops').insert(def.shop).select().single(), 'shop')
  const S = shop.id
  for (const [u, p, name, level, role] of def.users) {
    await user(u, p, name, level, S, role)
    USERS.push([u, p, `${def.shop.code} ${role ?? 'Shop Admin'}`])
  }
  const uoms = ok(await admin.from('uoms').insert(def.uoms.map(([code, name]) => ({ shop_id: S, code, name }))).select())
  const cats = ok(await admin.from('categories').insert(def.categories.map((name) => ({ shop_id: S, name }))).select())
  const godowns = ok(await admin.from('godowns').insert(def.godowns.map(([code, name]) => ({ shop_id: S, code, name }))).select())
  const g = Object.fromEntries(godowns.map((x) => [x.code, x.id]))
  const racks = ok(await admin.from('sub_locations').insert(def.racks.map(([gd, code, name]) => ({ shop_id: S, godown_id: g[gd], code, name }))).select())
  const r = Object.fromEntries(racks.map((x) => [`${godowns.find((y) => y.id === x.godown_id).code}/${x.code}`, x.id]))
  const u = Object.fromEntries(uoms.map((x) => [x.code, x.id]))
  const c = Object.fromEntries(cats.map((x) => [x.name, x.id]))
  const items = ok(await admin.from('items').insert(def.items.map(([code, name, cat, uom, buy, sell, tax, brand]) => ({
    shop_id: S, code, name, category_id: c[cat], uom_id: u[uom], purchase_price: buy, sale_price: sell, tax_pct: tax, brand: brand ?? null,
  }))).select(), 'items')
  const it = Object.fromEntries(items.map((x) => [x.code, x.id]))
  ok(await admin.from('item_thresholds').insert(def.thresholds.map(([code, gd, min, max, reorder]) => ({
    shop_id: S, item_id: it[code], godown_id: g[gd], min_level: min, max_level: max, reorder_qty: reorder,
  }))))
  // One row at a time: a bulk insert would send null for columns a row leaves out.
  const sup = []
  for (const s of def.suppliers) sup.push(ok(await admin.from('suppliers').insert({ shop_id: S, ...s }).select().single(), s.code))
  const cus = []
  for (const s of def.customers) cus.push(ok(await admin.from('customers').insert({ shop_id: S, ...s }).select().single(), s.code))
  for (const [username, gd] of def.godownLimits ?? []) {
    const p = ok(await admin.from('profiles').select('id').eq('username', username).single())
    ok(await admin.from('user_godowns').insert({ user_id: p.id, shop_id: S, godown_id: g[gd] }))
  }
  return {
    S, g, r, it,
    sup: Object.fromEntries(sup.map((x) => [x.code, x.id])),
    cus: Object.fromEntries(cus.map((x) => [x.code, x.id])),
  }
}

// ---------------------------------------------------------------- shop 1: Sadar Traders, Karachi
const sad = await shopWithMasters({
  shop: { code: 'SAD', name: 'Sadar Traders', doc_prefix: 'SAD', address: 'Shop 12, Bohri Bazaar, Saddar, Karachi', phone: '021-32212345', ntn: '1234567-8' },
  users: [
    ['sadar.admin', 'Sadar1234', 'Sadar Admin', 'shop_admin', null],
    ['sadar.store', 'Store1234', 'Sadar Store Keeper', 'user', 'Store Keeper'],
    ['sadar.sales', 'Sales1234', 'Sadar Sales', 'user', 'Sales User'],
    ['sadar.accounts', 'Accounts1234', 'Sadar Accounts', 'user', 'Accountant'],
  ],
  uoms: [['MTR', 'Metre'], ['PCS', 'Pieces'], ['ROLL', 'Roll']],
  categories: ['Fabric', 'Accessories', 'Thread'],
  godowns: [['MAIN', 'Main godown'], ['BACK', 'Back store']],
  racks: [['MAIN', 'R1', 'Rack 1'], ['MAIN', 'R2', 'Rack 2'], ['BACK', 'B1', 'Bay 1']],
  items: [
    ['DEN-001', 'Denim 12oz blue', 'Fabric', 'MTR', 450, 600, 17, 'Crescent'],
    ['LAW-002', 'Lawn printed', 'Fabric', 'MTR', 300, 420, 17, 'Gul Ahmed'],
    ['COT-003', 'Cotton poplin white', 'Fabric', 'MTR', 220, 310, 17],
    ['KHD-004', 'Khaddar plain', 'Fabric', 'MTR', 380, 520, 17],
    ['SLK-005', 'Silk crepe', 'Fabric', 'MTR', 900, 1250, 17],
    ['LIN-006', 'Linen beige', 'Fabric', 'MTR', 650, 880, 17],
    ['BTN-010', 'Buttons metal (pack)', 'Accessories', 'PCS', 80, 120, 0],
    ['ZIP-011', 'Zip 9 inch', 'Accessories', 'PCS', 15, 25, 0],
    ['LAC-012', 'Lace border', 'Accessories', 'ROLL', 450, 650, 0],
    ['THR-020', 'Thread polyester white', 'Thread', 'PCS', 35, 55, 0],
    ['THR-021', 'Thread polyester black', 'Thread', 'PCS', 35, 55, 0],
    ['THR-022', 'Embroidery thread gold', 'Thread', 'PCS', 120, 180, 0],
  ],
  thresholds: [
    ['DEN-001', 'MAIN', 20, 100, 40], ['LAW-002', 'MAIN', 80, 150, 50], ['BTN-010', 'MAIN', 20, 120, 0],
    ['DEN-001', 'BACK', 5, 0, 10], ['ZIP-011', 'MAIN', 100, 400, 200], ['THR-020', 'MAIN', 40, 0, 60], ['SLK-005', 'MAIN', 10, 30, 0],
  ],
  suppliers: [
    { code: 'SUP-01', name: 'Faisalabad Textile Mills', phone: '041-8555000', payment_terms_days: 30, credit_limit: 500000, opening_balance: 25000, opening_balance_side: 'Cr', ntn: '7654321-0' },
    { code: 'SUP-02', name: 'Lahore Accessories Co', phone: '042-3577100', payment_terms_days: 0 },
    { code: 'SUP-03', name: 'Karachi Thread House', phone: '021-32550011', payment_terms_days: 15 },
  ],
  customers: [
    { code: 'CUS-01', name: 'Ali Garments', phone: '0300-1112223', customer_type: 'wholesale', credit_limit: 60000, opening_balance: 40000, opening_balance_side: 'Dr', payment_terms_days: 15 },
    { code: 'CUS-02', name: 'Noor Tailors', phone: '0321-5556667', customer_type: 'regular', payment_terms_days: 0 },
    { code: 'CUS-03', name: 'Zainab Boutique', phone: '0333-4445556', customer_type: 'regular', credit_limit: 30000, payment_terms_days: 30 },
  ],
  godownLimits: [['sadar.store', 'BACK']],
})

// ---------------------------------------------------------------- shop 2: Gulberg Fabrics, Lahore
const gul = await shopWithMasters({
  shop: { code: 'GUL', name: 'Gulberg Fabrics', doc_prefix: 'GUL', address: 'Main Market, Gulberg II, Lahore', phone: '042-35761234' },
  users: [
    ['gul.admin', 'Gul12345', 'Gulberg Admin', 'shop_admin', null],
    ['gul.store', 'Store1234', 'Gulberg Store Keeper', 'user', 'Store Keeper'],
    ['gul.sales', 'Sales1234', 'Gulberg Sales', 'user', 'Sales User'],
    ['gul.accounts', 'Accounts1234', 'Gulberg Accounts', 'user', 'Accountant'],
  ],
  uoms: [['MTR', 'Metre'], ['PCS', 'Pieces']],
  categories: ['Fabric', 'Readymade'],
  godowns: [['MAIN', 'Gulberg godown']],
  racks: [['MAIN', 'A', 'Aisle A'], ['MAIN', 'B', 'Aisle B']],
  items: [
    ['G-CHF', 'Chiffon dyed', 'Fabric', 'MTR', 400, 560, 17],
    ['G-ORG', 'Organza plain', 'Fabric', 'MTR', 350, 500, 17],
    ['G-VEL', 'Velvet maroon', 'Fabric', 'MTR', 1100, 1500, 17],
    ['G-JAC', 'Jacquard silver', 'Fabric', 'MTR', 800, 1100, 17],
    ['G-KUR', 'Kurta cotton (M)', 'Readymade', 'PCS', 1200, 1800, 0],
    ['G-SHW', 'Shawl wool', 'Readymade', 'PCS', 1800, 2600, 0],
    ['G-DUP', 'Dupatta lawn', 'Readymade', 'PCS', 450, 700, 0],
    ['G-WAI', 'Waistcoat (L)', 'Readymade', 'PCS', 2500, 3500, 0],
  ],
  thresholds: [['G-CHF', 'MAIN', 30, 120, 50], ['G-KUR', 'MAIN', 10, 40, 20], ['G-SHW', 'MAIN', 5, 20, 10]],
  suppliers: [
    { code: 'GS-01', name: 'Sialkot Weavers', payment_terms_days: 30, opening_balance: 15000, opening_balance_side: 'Cr' },
    { code: 'GS-02', name: 'Multan Garments Ltd', payment_terms_days: 15 },
  ],
  customers: [
    { code: 'GC-01', name: 'Bilal Store', customer_type: 'wholesale', credit_limit: 80000, payment_terms_days: 15, opening_balance: 12000, opening_balance_side: 'Dr' },
    { code: 'GC-02', name: 'Sana Designer', customer_type: 'regular', credit_limit: 25000, payment_terms_days: 30 },
  ],
})

// ---------------------------------------------------------------- transactions (as each shop's admin)
async function grn(c, d) {
  const id = ok(await c.rpc('save_grn', { p_doc: d.doc, p_lines: d.lines }), 'save_grn')
  if (d.post !== false) ok(await c.rpc('post_grn', { p_id: id }), 'post_grn')
  return id
}
async function sale(c, doc, lines, post = true) {
  const id = ok(await c.rpc('save_sales_invoice', { p_doc: doc, p_lines: lines }), 'save_sales_invoice')
  if (post) ok(await c.rpc('post_sales_invoice', { p_id: id }), 'post_sales_invoice')
  return id
}
const linesOf = async (c, table, fk, id) => ok(await c.from(table).select('id, item_id, qty').eq(fk, id).order('line_no'))

{
  const c = await signIn('sadar.admin', 'Sadar1234')
  const { g, r, it, sup, cus } = sad
  const L = (code, rack, qty, unit_price) => ({ item_id: it[code], sub_location_id: rack ? r[rack] : null, qty, unit_price })
  // Receipts of stock over the last two months
  await grn(c, { doc: { doc_date: day(60), supplier_id: sup['SUP-01'], godown_id: g.MAIN, supplier_invoice_no: 'FTM-7701' }, lines: [
    L('DEN-001', 'MAIN/R1', 100, 450), L('DEN-001', 'MAIN/R2', 20, 450), L('LAW-002', 'MAIN/R1', 100, 300), L('COT-003', 'MAIN/R2', 80, 220),
    L('KHD-004', 'MAIN/R2', 60, 380), L('SLK-005', 'MAIN/R1', 25, 900), L('LIN-006', 'MAIN/R2', 40, 650)] })
  await grn(c, { doc: { doc_date: day(45), supplier_id: sup['SUP-02'], godown_id: g.MAIN, supplier_invoice_no: 'LAC-554' }, lines: [
    L('BTN-010', null, 140, 80), L('ZIP-011', null, 300, 15), L('LAC-012', 'MAIN/R1', 12, 450)] })
  const g3 = await grn(c, { doc: { doc_date: day(10), supplier_id: sup['SUP-03'], godown_id: g.MAIN, supplier_invoice_no: 'KTH-1209' }, lines: [
    L('THR-020', null, 120, 35), L('THR-021', null, 100, 35), L('THR-022', null, 40, 120)] })
  await grn(c, { doc: { doc_date: day(20), supplier_id: sup['SUP-01'], godown_id: g.BACK, supplier_invoice_no: 'FTM-8020' }, lines: [L('DEN-001', 'BACK/B1', 30, 460)] })
  await grn(c, { post: false, doc: { doc_date: day(0), supplier_id: sup['SUP-01'], godown_id: g.MAIN, supplier_invoice_no: 'FTM-9001', remarks: 'Waiting for the bill' }, lines: [L('LAW-002', 'MAIN/R1', 50, 305)] })
  // Purchase return of 10 black threads (wrong shade)
  const gl = (await linesOf(c, 'grn_lines', 'grn_id', g3))[1]
  const pr = ok(await c.rpc('save_purchase_return', { p_doc: { doc_date: day(8), grn_id: g3, reason: 'Wrong shade' }, p_lines: [{ grn_line_id: gl.id, qty: 10 }] }))
  ok(await c.rpc('post_purchase_return', { p_id: pr }))

  // Credit sales (for aging) and cash sales over the last 10 days
  await sale(c, { doc_date: day(45), customer_id: cus['CUS-01'], godown_id: g.MAIN, payment_type: 'credit' }, [L('LAW-002', 'MAIN/R1', 20, 420)])
  await sale(c, { doc_date: day(25), customer_id: cus['CUS-02'], godown_id: g.MAIN, payment_type: 'credit', amount_received: 1000 }, [L('COT-003', 'MAIN/R2', 10, 310)])
  const si3 = await sale(c, { doc_date: day(12), customer_id: cus['CUS-03'], godown_id: g.MAIN, payment_type: 'credit' }, [L('SLK-005', 'MAIN/R1', 6, 1250), L('LAC-012', 'MAIN/R1', 2, 650)])
  for (const [k, code, rack, qty, price] of [[9, 'DEN-001', 'MAIN/R1', 3, 650], [7, 'BTN-010', null, 12, 120], [6, 'KHD-004', 'MAIN/R2', 4, 520],
    [4, 'DEN-001', 'MAIN/R1', 5, 650], [3, 'ZIP-011', null, 40, 25], [2, 'LAW-002', 'MAIN/R1', 6, 420], [1, 'DEN-001', 'MAIN/R2', 2, 650],
    [1, 'THR-020', null, 30, 55], [0, 'BTN-010', null, 20, 120], [0, 'DEN-001', 'MAIN/R1', 4, 650], [0, 'LIN-006', 'MAIN/R2', 3, 880]]) {
    await sale(c, { doc_date: day(k), godown_id: g.MAIN, payment_type: 'cash' }, [L(code, rack, qty, price)])
  }
  await sale(c, { doc_date: day(0), customer_id: cus['CUS-01'], godown_id: g.MAIN, payment_type: 'credit', remarks: 'Confirm price before posting' }, [L('DEN-001', 'MAIN/R1', 10, 640)], false)
  await sale(c, { doc_date: day(0), godown_id: g.MAIN, payment_type: 'cash', created_by_voice: true, voice_transcript: 'do meter silk walk-in ko' }, [L('SLK-005', 'MAIN/R1', 2, 1250)], false)
  // Sales return: one silk metre back from Zainab Boutique
  const sl = (await linesOf(c, 'sales_invoice_lines', 'invoice_id', si3))[0]
  const sr = ok(await c.rpc('save_sales_return', { p_doc: { doc_date: day(5), invoice_id: si3, reason: 'Colour fault' }, p_lines: [{ invoice_line_id: sl.id, qty: 1 }] }))
  ok(await c.rpc('post_sales_return', { p_id: sr }))

  // Transfers: a direct one, and a two-step one still in transit
  const st = ok(await c.rpc('save_stock_transfer', { p_doc: { doc_date: day(7), from_godown_id: g.MAIN, to_godown_id: g.BACK }, p_lines: [
    { item_id: it['LAW-002'], from_sub_location_id: r['MAIN/R1'], to_sub_location_id: r['BACK/B1'], qty: 15 }] }))
  ok(await c.rpc('post_stock_transfer', { p_id: st }))
  const st2 = ok(await c.rpc('save_stock_transfer', { p_doc: { doc_date: day(1), from_godown_id: g.MAIN, to_godown_id: g.BACK, two_step: true }, p_lines: [
    { item_id: it['ZIP-011'], qty: 50, to_sub_location_id: r['BACK/B1'] }] }))
  ok(await c.rpc('post_stock_transfer', { p_id: st2 }))

  // Adjustments: water damage (posted) and a stock count waiting for approval
  const sa = ok(await c.rpc('save_stock_adjustment', { p_doc: { doc_date: day(3), godown_id: g.MAIN, kind: 'damage', reason: 'Roof leak' }, p_lines: [
    { item_id: it['COT-003'], sub_location_id: r['MAIN/R2'], qty_change: -2 }] }))
  ok(await c.rpc('post_stock_adjustment', { p_id: sa }))
  ok(await c.rpc('save_stock_adjustment', { p_doc: { doc_date: day(0), godown_id: g.MAIN, kind: 'count', reason: 'Monthly count' }, p_lines: [
    { item_id: it['THR-021'], counted_qty: 88 }] }))

  // Money: supplier payments (cash, and a cheque due in three days) and customer receipts
  ok(await c.rpc('post_payment', { p_id: ok(await c.rpc('save_supplier_payment', { p_doc: { doc_date: day(15), party_id: sup['SUP-01'], amount: 50000, method: 'bank', reference: 'HBL-TRF-2231' }, p_allocations: [] })) }))
  ok(await c.rpc('post_payment', { p_id: ok(await c.rpc('save_supplier_payment', { p_doc: { doc_date: day(2), party_id: sup['SUP-02'], amount: 15000, method: 'cheque', cheque_no: '004512', cheque_date: day(-3) }, p_allocations: [] })) }))
  ok(await c.rpc('post_receipt', { p_id: ok(await c.rpc('save_customer_receipt', { p_doc: { doc_date: day(12), party_id: cus['CUS-01'], amount: 20000, method: 'cash' }, p_allocations: [] })) }))
  ok(await c.rpc('post_receipt', { p_id: ok(await c.rpc('save_customer_receipt', { p_doc: { doc_date: day(4), party_id: cus['CUS-03'], amount: 3000, method: 'bank', reference: 'MCB-778' }, p_allocations: [] })) }))
}

{
  const c = await signIn('gul.admin', 'Gul12345')
  const { g, r, it, sup, cus } = gul
  const L = (code, rack, qty, unit_price) => ({ item_id: it[code], sub_location_id: rack ? r[rack] : null, qty, unit_price })
  await grn(c, { doc: { doc_date: day(40), supplier_id: sup['GS-01'], godown_id: g.MAIN, supplier_invoice_no: 'SW-301' }, lines: [
    L('G-CHF', 'MAIN/A', 120, 400), L('G-ORG', 'MAIN/A', 80, 350), L('G-VEL', 'MAIN/B', 30, 1100), L('G-JAC', 'MAIN/B', 40, 800)] })
  await grn(c, { doc: { doc_date: day(18), supplier_id: sup['GS-02'], godown_id: g.MAIN, supplier_invoice_no: 'MG-88' }, lines: [
    L('G-KUR', 'MAIN/B', 30, 1200), L('G-SHW', 'MAIN/B', 12, 1800), L('G-DUP', 'MAIN/A', 50, 450), L('G-WAI', 'MAIN/B', 10, 2500)] })
  await sale(c, { doc_date: day(20), customer_id: cus['GC-01'], godown_id: g.MAIN, payment_type: 'credit' }, [L('G-CHF', 'MAIN/A', 40, 540), L('G-ORG', 'MAIN/A', 20, 480)])
  await sale(c, { doc_date: day(6), customer_id: cus['GC-02'], godown_id: g.MAIN, payment_type: 'credit' }, [L('G-SHW', 'MAIN/B', 3, 2600)])
  for (const [k, code, rack, qty, price] of [[5, 'G-KUR', 'MAIN/B', 4, 1800], [3, 'G-DUP', 'MAIN/A', 6, 700], [1, 'G-WAI', 'MAIN/B', 1, 3500], [0, 'G-CHF', 'MAIN/A', 5, 560]]) {
    await sale(c, { doc_date: day(k), godown_id: g.MAIN, payment_type: 'cash' }, [L(code, rack, qty, price)])
  }
  ok(await c.rpc('post_receipt', { p_id: ok(await c.rpc('save_customer_receipt', { p_doc: { doc_date: day(8), party_id: cus['GC-01'], amount: 15000, method: 'cash' }, p_allocations: [] })) }))
  ok(await c.rpc('post_payment', { p_id: ok(await c.rpc('save_supplier_payment', { p_doc: { doc_date: day(10), party_id: sup['GS-01'], amount: 40000, method: 'bank' }, p_allocations: [] })) }))
}

console.log('Demo data loaded. Sign in with (username / password / role):')
for (const [u, p, role] of USERS) console.log(`  ${u.padEnd(16)} ${p.padEnd(14)} ${role}`)
