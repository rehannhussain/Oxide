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
  // Part numbers and alternate codes (OEM:, SUPPLIER:, OLD: prefixes set the kind; plain = cross-reference).
  for (const [code, part, alts = []] of def.parts ?? []) {
    ok(await admin.from('items').update({ part_no: part }).eq('id', it[code]), code)
    for (const a of alts) {
      const m = a.match(/^(OEM|SUPPLIER|OLD):\s*(.+)$/)
      ok(await admin.from('item_alt_codes').insert({ shop_id: S, item_id: it[code], code: m ? m[2] : a, kind: m ? m[1].toLowerCase() : 'cross_ref' }), code)
    }
  }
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

// ---------------------------------------------------------------- shop 1: Saddar Computers, Karachi
const sad = await shopWithMasters({
  shop: { code: 'SAD', name: 'Saddar Computers', doc_prefix: 'SAD', address: 'Shop 12, Regal Trade Square, Saddar, Karachi', phone: '021-32212345', ntn: '1234567-8' },
  users: [
    ['sadar.admin', 'Sadar1234', 'Saddar Admin', 'shop_admin', null],
    ['sadar.store', 'Store1234', 'Saddar Store Keeper', 'user', 'Store Keeper'],
    ['sadar.sales', 'Sales1234', 'Saddar Sales', 'user', 'Sales User'],
    ['sadar.accounts', 'Accounts1234', 'Saddar Accounts', 'user', 'Accountant'],
  ],
  uoms: [['PCS', 'Pieces'], ['BOX', 'Box']],
  categories: ['Laptops', 'Storage', 'Memory', 'Monitors', 'Printers', 'Accessories'],
  godowns: [['MAIN', 'Main store'], ['BACK', 'Back store']],
  racks: [['MAIN', 'R1', 'Rack 1'], ['MAIN', 'R2', 'Rack 2'], ['BACK', 'B1', 'Bay 1']],
  items: [
    ['LAP-001', 'Dell Latitude 5440 laptop', 'Laptops', 'PCS', 165000, 185000, 18, 'Dell'],
    ['LAP-002', 'HP ProBook 450 G10 laptop', 'Laptops', 'PCS', 150000, 172000, 18, 'HP'],
    ['SSD-010', 'Samsung 980 SSD 1TB', 'Storage', 'PCS', 18500, 22500, 18, 'Samsung'],
    ['SSD-011', 'Kingston A400 SSD 480GB', 'Storage', 'PCS', 7200, 8900, 18, 'Kingston'],
    ['RAM-020', 'Kingston 16GB DDR4 RAM', 'Memory', 'PCS', 9800, 12500, 18, 'Kingston'],
    ['RAM-021', 'Corsair 8GB DDR4 RAM', 'Memory', 'PCS', 5200, 6800, 18, 'Corsair'],
    ['MON-030', 'Dell 24 inch monitor P2422H', 'Monitors', 'PCS', 42000, 49500, 18, 'Dell'],
    ['PRN-040', 'HP LaserJet M211 printer', 'Printers', 'PCS', 38000, 45000, 18, 'HP'],
    ['TON-041', 'HP 136A toner cartridge', 'Printers', 'PCS', 6500, 8200, 18, 'HP'],
    ['MOU-050', 'Logitech M185 wireless mouse', 'Accessories', 'PCS', 2100, 2900, 18, 'Logitech'],
    ['KEY-051', 'Logitech K120 keyboard', 'Accessories', 'PCS', 1800, 2500, 18, 'Logitech'],
    ['CAB-060', 'HDMI cable 1.5m (box of 10)', 'Accessories', 'BOX', 3500, 5000, 18],
  ],
  parts: [
    ['LAP-001', 'N010L544014', ['SUPPLIER: HCD-DL5440']], ['LAP-002', '85A50EA'], ['SSD-010', 'MZ-V8V1T0BW', ['OEM: MZ-V8V1T0']],
    ['SSD-011', 'SA400S37/480G'], ['RAM-020', 'KVR32N22D8/16'], ['MON-030', 'P2422H'], ['PRN-040', '6W0Y8A'],
    ['TON-041', 'W1360A', ['OLD: CF236A']], ['MOU-050', '910-002235'], ['KEY-051', '920-002478'],
  ],
  thresholds: [
    ['LAP-001', 'MAIN', 3, 15, 5], ['SSD-010', 'MAIN', 30, 80, 20], ['MOU-050', 'MAIN', 20, 120, 0],
    ['LAP-001', 'BACK', 2, 0, 3], ['KEY-051', 'MAIN', 100, 300, 100], ['TON-041', 'MAIN', 40, 0, 30], ['MON-030', 'MAIN', 3, 10, 0],
  ],
  suppliers: [
    { code: 'SUP-01', name: 'Hafeez Centre Distributors', phone: '042-35710000', payment_terms_days: 30, credit_limit: 500000, opening_balance: 25000, opening_balance_side: 'Cr', ntn: '7654321-0' },
    { code: 'SUP-02', name: 'Techno City Traders', phone: '021-32577100', payment_terms_days: 0 },
    { code: 'SUP-03', name: 'Galaxy IT Supplies', phone: '021-32550011', payment_terms_days: 15 },
  ],
  customers: [
    { code: 'CUS-01', name: 'Bright Solutions Pvt Ltd', phone: '0300-1112223', customer_type: 'wholesale', credit_limit: 60000, opening_balance: 40000, opening_balance_side: 'Dr', payment_terms_days: 15 },
    { code: 'CUS-02', name: 'Noor Internet Cafe', phone: '0321-5556667', customer_type: 'regular', payment_terms_days: 0 },
    { code: 'CUS-03', name: 'City School System', phone: '0333-4445556', customer_type: 'regular', credit_limit: 30000, payment_terms_days: 30 },
  ],
  godownLimits: [['sadar.store', 'BACK']],
})
// The daily low-stock email is switched on for Saddar Computers (nothing is sent until RESEND_API_KEY is set).
ok(await admin.from('settings').update({ low_stock_email_enabled: true, low_stock_email_to: 'stock@example.com' }).eq('shop_id', sad.S))

// ---------------------------------------------------------------- shop 2: Gulberg Auto Parts, Lahore
const gul = await shopWithMasters({
  shop: { code: 'GUL', name: 'Gulberg Auto Parts', doc_prefix: 'GUL', address: 'Main Boulevard, Gulberg II, Lahore', phone: '042-35761234' },
  users: [
    ['gul.admin', 'Gul12345', 'Gulberg Admin', 'shop_admin', null],
    ['gul.store', 'Store1234', 'Gulberg Store Keeper', 'user', 'Store Keeper'],
    ['gul.sales', 'Sales1234', 'Gulberg Sales', 'user', 'Sales User'],
    ['gul.accounts', 'Accounts1234', 'Gulberg Accounts', 'user', 'Accountant'],
  ],
  uoms: [['PCS', 'Pieces'], ['SET', 'Set'], ['CAN', 'Can']],
  categories: ['Brakes', 'Filters', 'Ignition', 'Lubricants', 'Electrical', 'Accessories'],
  godowns: [['MAIN', 'Gulberg store']],
  racks: [['MAIN', 'A', 'Aisle A'], ['MAIN', 'B', 'Aisle B']],
  items: [
    ['AP-BRK-01', 'Brake pads front Toyota Corolla', 'Brakes', 'SET', 4500, 6200, 18, 'Toyota'],
    ['AP-BRK-02', 'Brake pads front Honda Civic', 'Brakes', 'SET', 5200, 7000, 18, 'Honda'],
    ['AP-FLT-01', 'Oil filter Suzuki Mehran', 'Filters', 'PCS', 450, 700, 18, 'Suzuki'],
    ['AP-FLT-02', 'Air filter Toyota Corolla', 'Filters', 'PCS', 1500, 2200, 18, 'Toyota'],
    ['AP-SPK-01', 'Spark plug NGK BKR6E', 'Ignition', 'PCS', 650, 950, 18, 'NGK'],
    ['AP-OIL-01', 'Engine oil Shell Helix 5W-30 4L', 'Lubricants', 'CAN', 7800, 9500, 18, 'Shell'],
    ['AP-BAT-01', 'Battery AGS 12V 55Ah', 'Electrical', 'PCS', 14500, 18500, 18, 'AGS'],
    ['AP-WIP-01', 'Wiper blades pair 22 inch', 'Accessories', 'SET', 900, 1500, 18],
  ],
  parts: [
    ['AP-BRK-01', '04465-02220', ['D2210', 'SUPPLIER: SAT-BP-COR']], ['AP-BRK-02', '45022-S5A-E50', ['D1394']],
    ['AP-FLT-01', '16510-80002', ['C-1002', 'OLD: 16510-60B00']], ['AP-FLT-02', '17801-21050', ['A-1050']],
    ['AP-SPK-01', 'BKR6E', ['7938']], ['AP-OIL-01', '550046302'], ['AP-BAT-01', 'NS60', ['SUPPLIER: AGS-55']],
  ],
  thresholds: [['AP-FLT-01', 'MAIN', 30, 120, 50], ['AP-BRK-01', 'MAIN', 10, 40, 20], ['AP-BAT-01', 'MAIN', 5, 20, 10]],
  suppliers: [
    { code: 'GS-01', name: 'Shahalam Auto Traders', payment_terms_days: 30, opening_balance: 15000, opening_balance_side: 'Cr' },
    { code: 'GS-02', name: 'Pak Auto Parts Distributors', payment_terms_days: 15 },
  ],
  customers: [
    { code: 'GC-01', name: 'Bilal Motors Workshop', customer_type: 'wholesale', credit_limit: 80000, payment_terms_days: 15, opening_balance: 12000, opening_balance_side: 'Dr' },
    { code: 'GC-02', name: 'Sana Car Care', customer_type: 'regular', credit_limit: 25000, payment_terms_days: 30 },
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
  await grn(c, { doc: { doc_date: day(60), supplier_id: sup['SUP-01'], godown_id: g.MAIN, supplier_invoice_no: 'HCD-7701' }, lines: [
    L('LAP-001', 'MAIN/R1', 10, 165000), L('LAP-001', 'MAIN/R2', 2, 165000), L('LAP-002', 'MAIN/R1', 8, 150000), L('SSD-010', 'MAIN/R2', 40, 18500),
    L('SSD-011', 'MAIN/R2', 30, 7200), L('RAM-020', 'MAIN/R2', 50, 9800), L('MON-030', 'MAIN/R1', 12, 42000)] })
  await grn(c, { doc: { doc_date: day(45), supplier_id: sup['SUP-02'], godown_id: g.MAIN, supplier_invoice_no: 'TCT-554' }, lines: [
    L('MOU-050', null, 140, 2100), L('KEY-051', null, 100, 1800), L('CAB-060', 'MAIN/R1', 12, 3500)] })
  const g3 = await grn(c, { doc: { doc_date: day(10), supplier_id: sup['SUP-03'], godown_id: g.MAIN, supplier_invoice_no: 'GIT-1209' }, lines: [
    L('PRN-040', null, 10, 38000), L('TON-041', null, 60, 6500), L('RAM-021', null, 40, 5200)] })
  await grn(c, { doc: { doc_date: day(20), supplier_id: sup['SUP-01'], godown_id: g.BACK, supplier_invoice_no: 'HCD-8020' }, lines: [L('LAP-001', 'BACK/B1', 5, 166000)] })
  await grn(c, { post: false, doc: { doc_date: day(0), supplier_id: sup['SUP-01'], godown_id: g.MAIN, supplier_invoice_no: 'HCD-9001', remarks: 'Waiting for the bill' }, lines: [L('SSD-010', 'MAIN/R2', 20, 18700)] })
  // Purchase return of 4 toner cartridges (wrong model)
  const gl = (await linesOf(c, 'grn_lines', 'grn_id', g3))[1]
  const pr = ok(await c.rpc('save_purchase_return', { p_doc: { doc_date: day(8), grn_id: g3, reason: 'Wrong model' }, p_lines: [{ grn_line_id: gl.id, qty: 4 }] }))
  ok(await c.rpc('post_purchase_return', { p_id: pr }))

  // Credit sales (for aging) and cash sales over the last 10 days
  await sale(c, { doc_date: day(45), customer_id: cus['CUS-01'], godown_id: g.MAIN, payment_type: 'credit' }, [L('RAM-020', 'MAIN/R2', 4, 12500)])
  await sale(c, { doc_date: day(25), customer_id: cus['CUS-02'], godown_id: g.MAIN, payment_type: 'credit', amount_received: 1000 }, [L('MOU-050', null, 10, 2900)])
  const si3 = await sale(c, { doc_date: day(12), customer_id: cus['CUS-03'], godown_id: g.MAIN, payment_type: 'credit' }, [L('LAP-002', 'MAIN/R1', 1, 172000), L('CAB-060', 'MAIN/R1', 2, 5000)])
  for (const [k, code, rack, qty, price] of [[9, 'SSD-011', 'MAIN/R2', 2, 8900], [7, 'MOU-050', null, 12, 2900], [6, 'RAM-021', null, 3, 6800],
    [4, 'SSD-010', 'MAIN/R2', 1, 22500], [3, 'KEY-051', null, 6, 2500], [2, 'MON-030', 'MAIN/R1', 1, 49500], [1, 'LAP-001', 'MAIN/R2', 1, 185000],
    [1, 'TON-041', null, 5, 8200], [0, 'MOU-050', null, 4, 2900], [0, 'RAM-020', 'MAIN/R2', 2, 12500], [0, 'CAB-060', 'MAIN/R1', 1, 5000]]) {
    await sale(c, { doc_date: day(k), godown_id: g.MAIN, payment_type: 'cash' }, [L(code, rack, qty, price)])
  }
  await sale(c, { doc_date: day(0), customer_id: cus['CUS-01'], godown_id: g.MAIN, payment_type: 'credit', remarks: 'Confirm price before posting' }, [L('LAP-001', 'MAIN/R1', 1, 182000)], false)
  await sale(c, { doc_date: day(0), godown_id: g.MAIN, payment_type: 'cash', created_by_voice: true, voice_transcript: 'ek samsung ssd walk-in ko' }, [L('SSD-010', 'MAIN/R2', 1, 22500)], false)
  // Sales return: one HDMI cable box back from City School System
  const sl = (await linesOf(c, 'sales_invoice_lines', 'invoice_id', si3))[1]
  const sr = ok(await c.rpc('save_sales_return', { p_doc: { doc_date: day(5), invoice_id: si3, reason: 'Not needed' }, p_lines: [{ invoice_line_id: sl.id, qty: 1 }] }))
  ok(await c.rpc('post_sales_return', { p_id: sr }))

  // Transfers: a direct one, and a two-step one still in transit
  const st = ok(await c.rpc('save_stock_transfer', { p_doc: { doc_date: day(7), from_godown_id: g.MAIN, to_godown_id: g.BACK }, p_lines: [
    { item_id: it['LAP-002'], from_sub_location_id: r['MAIN/R1'], to_sub_location_id: r['BACK/B1'], qty: 2 }] }))
  ok(await c.rpc('post_stock_transfer', { p_id: st }))
  const st2 = ok(await c.rpc('save_stock_transfer', { p_doc: { doc_date: day(1), from_godown_id: g.MAIN, to_godown_id: g.BACK, two_step: true }, p_lines: [
    { item_id: it['MOU-050'], qty: 20, to_sub_location_id: r['BACK/B1'] }] }))
  ok(await c.rpc('post_stock_transfer', { p_id: st2 }))

  // Adjustments: a damaged monitor (posted) and a stock count waiting for approval
  const sa = ok(await c.rpc('save_stock_adjustment', { p_doc: { doc_date: day(3), godown_id: g.MAIN, kind: 'damage', reason: 'Screen cracked' }, p_lines: [
    { item_id: it['MON-030'], sub_location_id: r['MAIN/R1'], qty_change: -1 }] }))
  ok(await c.rpc('post_stock_adjustment', { p_id: sa }))
  ok(await c.rpc('save_stock_adjustment', { p_doc: { doc_date: day(0), godown_id: g.MAIN, kind: 'count', reason: 'Monthly count' }, p_lines: [
    { item_id: it['KEY-051'], counted_qty: 90 }] }))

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
  await grn(c, { doc: { doc_date: day(40), supplier_id: sup['GS-01'], godown_id: g.MAIN, supplier_invoice_no: 'SAT-301' }, lines: [
    L('AP-BRK-01', 'MAIN/A', 30, 4500), L('AP-BRK-02', 'MAIN/A', 20, 5200), L('AP-FLT-01', 'MAIN/A', 120, 450), L('AP-FLT-02', 'MAIN/B', 40, 1500)] })
  await grn(c, { doc: { doc_date: day(18), supplier_id: sup['GS-02'], godown_id: g.MAIN, supplier_invoice_no: 'PAP-88' }, lines: [
    L('AP-SPK-01', 'MAIN/A', 200, 650), L('AP-OIL-01', 'MAIN/B', 60, 7800), L('AP-BAT-01', 'MAIN/B', 12, 14500), L('AP-WIP-01', 'MAIN/A', 50, 900)] })
  await sale(c, { doc_date: day(20), customer_id: cus['GC-01'], godown_id: g.MAIN, payment_type: 'credit' }, [L('AP-FLT-01', 'MAIN/A', 40, 650), L('AP-SPK-01', 'MAIN/A', 20, 900)])
  await sale(c, { doc_date: day(6), customer_id: cus['GC-02'], godown_id: g.MAIN, payment_type: 'credit' }, [L('AP-BAT-01', 'MAIN/B', 1, 18500)])
  for (const [k, code, rack, qty, price] of [[5, 'AP-BRK-01', 'MAIN/A', 2, 6200], [3, 'AP-OIL-01', 'MAIN/B', 3, 9500], [1, 'AP-WIP-01', 'MAIN/A', 2, 1500], [0, 'AP-FLT-02', 'MAIN/B', 1, 2200]]) {
    await sale(c, { doc_date: day(k), godown_id: g.MAIN, payment_type: 'cash' }, [L(code, rack, qty, price)])
  }
  ok(await c.rpc('post_receipt', { p_id: ok(await c.rpc('save_customer_receipt', { p_doc: { doc_date: day(8), party_id: cus['GC-01'], amount: 15000, method: 'cash' }, p_allocations: [] })) }))
  ok(await c.rpc('post_payment', { p_id: ok(await c.rpc('save_supplier_payment', { p_doc: { doc_date: day(10), party_id: sup['GS-01'], amount: 40000, method: 'bank' }, p_allocations: [] })) }))
}

console.log('Demo data loaded. Sign in with (username / password / role):')
for (const [u, p, role] of USERS) console.log(`  ${u.padEnd(16)} ${p.padEnd(14)} ${role}`)
