import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import { unwrap } from '@/lib/api'
import { useAuth } from '@/features/auth/AuthProvider'
import { Card, CardContent } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { NativeSelect } from '@/components/ui/select'
import { Input } from '@/components/ui/input'
import { ItemPicker } from '@/features/docs/ItemPicker'
import { useMyGodowns } from '@/features/purchase/lookups'
import { ADJ_KINDS } from '@/features/stock/StockLists'
import { formatAmount, formatQty } from '@/lib/utils'
import { GodownFilter, ReportPage, isoToday, useDateRange, type RCol } from './ReportPage'

const DOC_PATHS: Record<string, string> = {
  GRN: '/txn/grn', PR: '/txn/purchase-returns', SI: '/txn/sales-invoices', SR: '/txn/sales-returns', ST: '/txn/transfers', SA: '/txn/adjustments',
}
const DOC_NAMES: Record<string, string> = {
  OPEN: 'Opening', GRN: 'GRN', PR: 'Purchase return', SI: 'Sale', SR: 'Sales return', ST: 'Transfer', SA: 'Adjustment',
}
const num = (rows: Record<string, unknown>[], keys: string[]) => rows.map((r) => ({ ...r, ...Object.fromEntries(keys.map((k) => [k, r[k] == null ? null : Number(r[k])])) }))

async function rpc<T>(fn: string, args: Record<string, unknown>, numeric: string[]): Promise<T[]> {
  return num(unwrap(await supabase.rpc(fn, args)) as Record<string, unknown>[], numeric) as T[]
}

// ---------------------------------------------------------------- Stock ledger
interface LedgerRow { seq: number; doc_date: string; doc_type: string; doc_id: string | null; doc_no: string | null; godown_code: string | null; sub_location_code: string | null; qty_in: number | null; qty_out: number | null; rate: number | null; value: number | null; balance: number }
export function StockLedgerReport() {
  const range = useDateRange()
  const [item, setItem] = useState<{ id: string; code: string; name: string } | null>(null)
  const [godown, setGodown] = useState('')
  const q = useQuery({
    queryKey: ['rpt_stock_ledger', item?.id, godown, range.from, range.to],
    enabled: Boolean(item),
    queryFn: () => rpc<LedgerRow>('rpt_stock_ledger', { p_item: item!.id, p_godown: godown || null, p_from: range.from, p_to: range.to }, ['qty_in', 'qty_out', 'rate', 'value', 'balance']),
  })
  const cols: RCol<LedgerRow>[] = [
    { header: 'Date', value: (r) => r.doc_date, fmt: 'date' },
    { header: 'Type', value: (r) => DOC_NAMES[r.doc_type] ?? r.doc_type },
    { header: 'Doc no.', value: (r) => r.doc_no, fmt: 'code', link: (r) => (r.doc_id && DOC_PATHS[r.doc_type] ? `${DOC_PATHS[r.doc_type]}/${r.doc_id}` : null) },
    { header: 'Godown', value: (r) => r.godown_code },
    { header: 'Rack', value: (r) => r.sub_location_code },
    { header: 'In', value: (r) => r.qty_in || null, fmt: 'qty', total: true },
    { header: 'Out', value: (r) => r.qty_out || null, fmt: 'qty', total: true },
    { header: 'Rate', value: (r) => r.rate, fmt: 'money' },
    { header: 'Balance', value: (r) => r.balance, fmt: 'qty', className: (r) => (r.doc_type === 'OPEN' ? 'font-semibold' : '') },
  ]
  return (
    <ReportPage iface="rpt_stock_ledger" title="Stock Ledger" description="Every movement of one item with a running balance. Pick an item to start."
      subtitle={item ? `${item.code} ${item.name}, ${range.label}` : range.label}
      filters={<><div className="w-72"><ItemPicker value={item} onPick={(it) => setItem({ id: it.id, code: it.code, name: it.name })} /></div><GodownFilter value={godown} onChange={setGodown} />{range.controls}</>}
      columns={cols} rows={item ? q.data : []} isLoading={q.isLoading && Boolean(item)} error={q.error}
      searchText={(r) => `${r.doc_no ?? ''} ${r.doc_type}`} rowKey={(r) => `${r.seq}-${r.doc_type}`}
      empty={item ? 'No movements in this period' : 'Pick an item to see its ledger'} />
  )
}

// ---------------------------------------------------------------- Stock summary
interface SummaryRow { item_id: string; item_code: string; item_name: string; category_name: string | null; uom: string; opening: number; purchased: number; sold: number; transfer_in: number; transfer_out: number; adjusted: number; closing: number; avg_cost: number; closing_value: number }
export function StockSummaryReport() {
  const range = useDateRange()
  const [godown, setGodown] = useState('')
  const q = useQuery({
    queryKey: ['rpt_stock_summary', godown, range.from, range.to],
    queryFn: () => rpc<SummaryRow>('rpt_stock_summary', { p_from: range.from, p_to: range.to, p_godown: godown || null },
      ['opening', 'purchased', 'sold', 'transfer_in', 'transfer_out', 'adjusted', 'closing', 'avg_cost', 'closing_value']),
  })
  const cols: RCol<SummaryRow>[] = [
    { header: 'Code', value: (r) => r.item_code, fmt: 'code' },
    { header: 'Item', value: (r) => r.item_name },
    { header: 'Category', value: (r) => r.category_name },
    { header: 'Unit', value: (r) => r.uom },
    { header: 'Opening', value: (r) => r.opening, fmt: 'qty', total: true },
    { header: 'Purchased', value: (r) => r.purchased, fmt: 'qty', total: true },
    { header: 'Sold', value: (r) => r.sold, fmt: 'qty', total: true },
    { header: 'Transfer in', value: (r) => r.transfer_in, fmt: 'qty', total: true },
    { header: 'Transfer out', value: (r) => r.transfer_out, fmt: 'qty', total: true },
    { header: 'Adjusted', value: (r) => r.adjusted, fmt: 'qty', total: true },
    { header: 'Closing', value: (r) => r.closing, fmt: 'qty', total: true },
    { header: 'Value', value: (r) => r.closing_value, fmt: 'money', total: true },
  ]
  return (
    <ReportPage iface="rpt_stock_summary" title="Stock Summary" description="Opening, movements and closing stock per item. Purchased is net of purchase returns; sold is net of sales returns. Value uses the average cost at the end of the period."
      subtitle={range.label} filters={<><GodownFilter value={godown} onChange={setGodown} />{range.controls}</>}
      columns={cols} rows={q.data} isLoading={q.isLoading} error={q.error}
      searchText={(r) => `${r.item_code} ${r.item_name} ${r.category_name ?? ''}`} rowKey={(r) => r.item_id} />
  )
}

// ---------------------------------------------------------------- Low stock & reorder
interface LowRow { item_id: string; item_code: string; item_name: string; uom: string; godown_id: string; godown_code: string; qty: number; min_level: number; max_level: number; reorder_qty: number; status: 'out' | 'low' | 'over'; suggested_qty: number; last_supplier: string | null; last_price: number | null }
const LOW: Record<LowRow['status'], { label: string; variant: 'danger' | 'warn' | 'info' }> = { out: { label: 'Out of stock', variant: 'danger' }, low: { label: 'Low', variant: 'warn' }, over: { label: 'Over max', variant: 'info' } }
export function LowStockReport() {
  const { settings } = useAuth()
  const [godown, setGodown] = useState('')
  const [status, setStatus] = useState('')
  const q = useQuery({
    queryKey: ['rpt_low_stock', godown],
    queryFn: () => rpc<LowRow>('rpt_low_stock', { p_godown: godown || null }, ['qty', 'min_level', 'max_level', 'reorder_qty', 'suggested_qty', 'last_price']),
  })
  const rows = q.data?.filter((r) => !status || (status === 'reorder' ? r.status !== 'over' : r.status === status))
  const orderValue = (rows ?? []).reduce((s, r) => s + r.suggested_qty * Number(r.last_price ?? 0), 0)
  const cols: RCol<LowRow>[] = [
    { header: 'Code', value: (r) => r.item_code, fmt: 'code' },
    { header: 'Item', value: (r) => r.item_name },
    { header: 'Godown', value: (r) => r.godown_code },
    { header: 'Status', value: (r) => LOW[r.status].label, className: (r) => (r.status === 'out' ? 'text-danger font-medium' : r.status === 'low' ? 'text-amber-700 font-medium' : 'text-blue-700') },
    { header: 'In stock', value: (r) => r.qty, fmt: 'qty' },
    { header: 'Min', value: (r) => r.min_level || null, fmt: 'qty' },
    { header: 'Max', value: (r) => r.max_level || null, fmt: 'qty' },
    { header: 'Suggested order', value: (r) => r.suggested_qty || null, fmt: 'qty', total: true },
    { header: 'Unit', value: (r) => r.uom },
    { header: 'Last supplier', value: (r) => r.last_supplier },
    { header: 'Last price', value: (r) => r.last_price, fmt: 'money' },
  ]
  return (
    <ReportPage iface="rpt_low_stock" title="Low Stock & Reorder" description="Items at or below their minimum level in a godown, with a suggested order up to the max level (or the reorder qty), and items above their max."
      filters={<>
        <GodownFilter value={godown} onChange={setGodown} />
        <NativeSelect value={status} onChange={(e) => setStatus(e.target.value)} className="w-40" aria-label="Status">
          <option value="">All</option><option value="reorder">To reorder</option><option value="out">Out of stock</option><option value="low">Low</option><option value="over">Over max</option>
        </NativeSelect>
      </>}
      before={rows && rows.some((r) => r.suggested_qty > 0) ? (
        <p className="mb-3 text-sm text-slate-600">Suggested orders at last purchase prices come to about <b>{formatAmount(orderValue, settings?.currency ?? 'PKR')}</b>.</p>
      ) : null}
      columns={cols} rows={rows} isLoading={q.isLoading} error={q.error}
      searchText={(r) => `${r.item_code} ${r.item_name} ${r.last_supplier ?? ''}`} rowKey={(r) => `${r.item_id}-${r.godown_id}`}
      empty="Nothing below minimum. Set min/max levels per godown on the item to use this report." />
  )
}
export { LOW as LOW_STATUS }

// ---------------------------------------------------------------- Location stock (item x godown)
interface StockRow { item_id: string; item_code: string; item_name: string; category_id: string | null; category_name: string | null; uom: string; godown_id: string; godown_code: string; sub_location_code: string | null; qty: number; avg_cost: number; value: number }
function useCurrentStock() {
  const { shop } = useAuth()
  return useQuery({
    queryKey: ['v_current_stock', 'report', shop?.id],
    enabled: Boolean(shop),
    queryFn: async () => (unwrap(await supabase.from('v_current_stock')
      .select('item_id, item_code, item_name, category_id, category_name, uom, godown_id, godown_code, sub_location_code, qty, avg_cost, value')
      .eq('shop_id', shop!.id).order('item_code').limit(20000)) as StockRow[]).map((r) => ({ ...r, qty: Number(r.qty), avg_cost: Number(r.avg_cost), value: Number(r.value) })),
  })
}
interface PivotRow { item_id: string; item_code: string; item_name: string; uom: string; by: Record<string, number>; total: number; racks: string }
/** Item x godown quantities. */
export function pivotByGodown(rows: StockRow[]): PivotRow[] {
  const m = new Map<string, PivotRow>()
  for (const r of rows) {
    const p = m.get(r.item_id) ?? { item_id: r.item_id, item_code: r.item_code, item_name: r.item_name, uom: r.uom, by: {}, total: 0, racks: '' }
    p.by[r.godown_id] = (p.by[r.godown_id] ?? 0) + r.qty
    p.total += r.qty
    if (r.sub_location_code && r.qty !== 0) p.racks = [p.racks, `${r.godown_code}/${r.sub_location_code} ${formatQty(r.qty)}`].filter(Boolean).join(', ')
    m.set(r.item_id, p)
  }
  return [...m.values()].filter((p) => p.total !== 0 || Object.values(p.by).some((v) => v !== 0))
}
export function LocationStockReport() {
  const q = useCurrentStock()
  const godowns = useMyGodowns()
  const rows = useMemo(() => pivotByGodown(q.data ?? []), [q.data])
  const gs = (godowns.data ?? []).filter((g) => (q.data ?? []).some((r) => r.godown_id === g.id))
  const cols: RCol<PivotRow>[] = [
    { header: 'Code', value: (r) => r.item_code, fmt: 'code' },
    { header: 'Item', value: (r) => r.item_name },
    { header: 'Unit', value: (r) => r.uom },
    ...gs.map((g): RCol<PivotRow> => ({ header: g.code, value: (r) => r.by[g.id] ?? null, fmt: 'qty', total: true })),
    { header: 'Total', value: (r) => r.total, fmt: 'qty', total: true },
    { header: 'Racks', value: (r) => r.racks, className: () => 'text-xs text-slate-500' },
  ]
  return (
    <ReportPage iface="rpt_location_stock" title="Location Stock" description="Quantity of each item in every godown side by side, with the rack/shelf breakdown."
      columns={cols} rows={rows} isLoading={q.isLoading} error={q.error}
      searchText={(r) => `${r.item_code} ${r.item_name} ${r.racks}`} rowKey={(r) => r.item_id} />
  )
}

// ---------------------------------------------------------------- Stock valuation
interface ValRow { key: string; name: string; items: number; qty: number; value: number; share: number }
/** Sum stock value by category or godown, with each group's share of the total. */
export function valuationBy(rows: StockRow[], by: 'category' | 'godown' | 'item'): ValRow[] {
  const m = new Map<string, ValRow & { ids: Set<string> }>()
  for (const r of rows) {
    const key = by === 'category' ? r.category_id ?? 'none' : by === 'godown' ? r.godown_id : r.item_id
    const name = by === 'category' ? r.category_name ?? 'No category' : by === 'godown' ? r.godown_code : `${r.item_code} ${r.item_name}`
    const v = m.get(key) ?? { key, name, items: 0, qty: 0, value: 0, share: 0, ids: new Set<string>() }
    v.ids.add(r.item_id); v.qty += r.qty; v.value += r.value
    m.set(key, v)
  }
  const total = [...m.values()].reduce((s, v) => s + v.value, 0)
  return [...m.values()].map(({ ids, ...v }) => ({ ...v, items: ids.size, value: Math.round(v.value * 100) / 100, share: total ? (v.value * 100) / total : 0 }))
    .filter((v) => v.qty !== 0 || v.value !== 0).sort((a, b) => b.value - a.value)
}
export function StockValuationReport() {
  const q = useCurrentStock()
  const [by, setBy] = useState<'category' | 'godown' | 'item'>('category')
  const [godown, setGodown] = useState('')
  const rows = useMemo(() => valuationBy((q.data ?? []).filter((r) => !godown || r.godown_id === godown), by), [q.data, by, godown])
  const label = by === 'category' ? 'Category' : by === 'godown' ? 'Godown' : 'Item'
  const cols: RCol<ValRow>[] = [
    { header: label, value: (r) => r.name },
    ...(by !== 'item' ? [{ header: 'Items', value: (r: ValRow) => r.items, fmt: 'int' as const }] : []),
    { header: 'Qty', value: (r) => r.qty, fmt: 'qty', total: true },
    { header: 'Value', value: (r) => r.value, fmt: 'money', total: true },
    { header: 'Share', value: (r) => r.share, fmt: 'pct' },
  ]
  return (
    <ReportPage iface="rpt_stock_valuation" title="Stock Valuation" description="Stock on hand valued at moving average cost."
      filters={<>
        <NativeSelect value={by} onChange={(e) => setBy(e.target.value as typeof by)} className="w-40" aria-label="Group by">
          <option value="category">By category</option><option value="godown">By godown</option><option value="item">By item</option>
        </NativeSelect>
        <GodownFilter value={godown} onChange={setGodown} />
      </>}
      columns={cols} rows={rows} isLoading={q.isLoading} error={q.error} searchText={(r) => r.name} rowKey={(r) => r.key} />
  )
}

// ---------------------------------------------------------------- Slow-moving
interface SlowRow { item_id: string; item_code: string; item_name: string; category_name: string | null; uom: string; qty: number; value: number; last_sale: string | null; last_receipt: string | null; sold_qty: number; days_idle: number }
export function SlowMovingReport() {
  const [days, setDays] = useState('90')
  const [asOf, setAsOf] = useState(isoToday())
  const [godown, setGodown] = useState('')
  const [only, setOnly] = useState('non')
  const q = useQuery({
    queryKey: ['rpt_slow_moving', days, asOf, godown],
    queryFn: () => rpc<SlowRow>('rpt_slow_moving', { p_days: Number(days), p_as_of: asOf, p_godown: godown || null }, ['qty', 'value', 'sold_qty', 'days_idle']),
  })
  const rows = q.data?.filter((r) => only === 'all' || (only === 'non' ? r.sold_qty <= 0 : r.sold_qty > 0 && r.sold_qty < r.qty / 2))
  const cols: RCol<SlowRow>[] = [
    { header: 'Code', value: (r) => r.item_code, fmt: 'code' },
    { header: 'Item', value: (r) => r.item_name },
    { header: 'Category', value: (r) => r.category_name },
    { header: 'In stock', value: (r) => r.qty, fmt: 'qty' },
    { header: 'Value', value: (r) => r.value, fmt: 'money', total: true },
    { header: `Sold (${days} days)`, value: (r) => r.sold_qty, fmt: 'qty' },
    { header: 'Last sale', value: (r) => r.last_sale ?? 'Never', fmt: 'text' },
    { header: 'Last received', value: (r) => r.last_receipt, fmt: 'date' },
    { header: 'Days idle', value: (r) => r.days_idle, fmt: 'int', className: (r) => (r.days_idle > Number(days) ? 'text-danger font-medium' : '') },
  ]
  return (
    <ReportPage iface="rpt_slow_moving" title="Slow-moving Items" description="Stock that is not selling. Non-moving: nothing sold in the period. Slow: sold less than half the stock on hand in the period."
      subtitle={`${days} days to ${asOf}`}
      filters={<>
        <NativeSelect value={only} onChange={(e) => setOnly(e.target.value)} className="w-36" aria-label="Show">
          <option value="non">Non-moving</option><option value="slow">Slow</option><option value="all">All in stock</option>
        </NativeSelect>
        <NativeSelect value={days} onChange={(e) => setDays(e.target.value)} className="w-32" aria-label="Period">
          {['30', '60', '90', '180', '365'].map((d) => <option key={d} value={d}>{d} days</option>)}
        </NativeSelect>
        <Input type="date" value={asOf} onChange={(e) => setAsOf(e.target.value)} className="w-38" aria-label="As of date" />
        <GodownFilter value={godown} onChange={setGodown} />
      </>}
      columns={cols} rows={rows} isLoading={q.isLoading} error={q.error}
      searchText={(r) => `${r.item_code} ${r.item_name} ${r.category_name ?? ''}`} rowKey={(r) => r.item_id} />
  )
}

// ---------------------------------------------------------------- Transfer & adjustment registers (line level)
interface StLine { id: string; qty: number; unit_cost: number | null; items: { code: string; name: string } | null; fr: { code: string } | null; tr: { code: string } | null
  stock_transfer_header: { id: string; doc_no: string; doc_date: string; status: string; received_at: string | null; fg: { code: string } | null; tg: { code: string } | null } }
export function TransferRegister() {
  const { shop } = useAuth()
  const range = useDateRange()
  const [state, setState] = useState('')
  const q = useQuery({
    queryKey: ['rpt_transfers', shop?.id, range.from, range.to],
    enabled: Boolean(shop),
    queryFn: async () => unwrap(await supabase.from('stock_transfer_lines')
      .select('id, qty, unit_cost, items!stock_transfer_lines_item_id_shop_id_fkey(code, name), fr:sub_locations!stock_transfer_lines_from_sub_location_id_from_godown_id_fkey(code), tr:sub_locations!stock_transfer_lines_to_sub_location_id_to_godown_id_fkey(code), stock_transfer_header!inner(id, doc_no, doc_date, status, received_at, fg:godowns!stock_transfer_header_from_godown_id_shop_id_fkey(code), tg:godowns!stock_transfer_header_to_godown_id_shop_id_fkey(code))')
      .eq('shop_id', shop!.id).eq('stock_transfer_header.status', 'posted')
      .gte('stock_transfer_header.doc_date', range.from).lte('stock_transfer_header.doc_date', range.to).limit(10000)) as unknown as StLine[],
  })
  const rows = (q.data ?? []).filter((r) => !state || (state === 'transit') === !r.stock_transfer_header.received_at)
    .sort((a, b) => a.stock_transfer_header.doc_date.localeCompare(b.stock_transfer_header.doc_date) || a.stock_transfer_header.doc_no.localeCompare(b.stock_transfer_header.doc_no))
  const cols: RCol<StLine>[] = [
    { header: 'Date', value: (r) => r.stock_transfer_header.doc_date, fmt: 'date' },
    { header: 'Transfer no.', value: (r) => r.stock_transfer_header.doc_no, fmt: 'code', link: (r) => `/txn/transfers/${r.stock_transfer_header.id}` },
    { header: 'From', value: (r) => [r.stock_transfer_header.fg?.code, r.fr?.code].filter(Boolean).join(' / ') },
    { header: 'To', value: (r) => [r.stock_transfer_header.tg?.code, r.tr?.code].filter(Boolean).join(' / ') },
    { header: 'Item', value: (r) => `${r.items?.code} ${r.items?.name}` },
    { header: 'Qty', value: (r) => Number(r.qty), fmt: 'qty', total: true },
    { header: 'Value', value: (r) => Math.round(Number(r.qty) * Number(r.unit_cost ?? 0) * 100) / 100, fmt: 'money', total: true },
    { header: 'State', value: (r) => (r.stock_transfer_header.received_at ? 'Received' : 'In transit') },
  ]
  return (
    <ReportPage iface="rpt_transfers" title="Transfer Register" description="Posted stock transfers, line by line." subtitle={range.label}
      filters={<>{range.controls}<NativeSelect value={state} onChange={(e) => setState(e.target.value)} className="w-36" aria-label="State"><option value="">All</option><option value="transit">In transit</option><option value="received">Received</option></NativeSelect></>}
      columns={cols} rows={rows} isLoading={q.isLoading} error={q.error}
      searchText={(r) => `${r.stock_transfer_header.doc_no} ${r.items?.code} ${r.items?.name}`} rowKey={(r) => r.id} />
  )
}

interface SaLine { id: string; qty_change: number; system_qty: number | null; counted_qty: number | null; value: number | null; items: { code: string; name: string } | null; sub_locations: { code: string } | null
  stock_adjustment_header: { id: string; doc_no: string; doc_date: string; kind: string; reason: string; godowns: { code: string } | null } }
export function AdjustmentRegister() {
  const { shop } = useAuth()
  const range = useDateRange()
  const [kind, setKind] = useState('')
  const q = useQuery({
    queryKey: ['rpt_adjustments', shop?.id, range.from, range.to],
    enabled: Boolean(shop),
    queryFn: async () => unwrap(await supabase.from('stock_adjustment_lines')
      .select('id, qty_change, system_qty, counted_qty, value, items!stock_adjustment_lines_item_id_shop_id_fkey(code, name), sub_locations!stock_adjustment_lines_sub_location_id_godown_id_fkey(code), stock_adjustment_header!inner(id, doc_no, doc_date, kind, reason, status, godowns!stock_adjustment_header_godown_id_shop_id_fkey(code))')
      .eq('shop_id', shop!.id).eq('stock_adjustment_header.status', 'posted')
      .gte('stock_adjustment_header.doc_date', range.from).lte('stock_adjustment_header.doc_date', range.to).limit(10000)) as unknown as SaLine[],
  })
  const rows = (q.data ?? []).filter((r) => !kind || r.stock_adjustment_header.kind === kind)
    .sort((a, b) => a.stock_adjustment_header.doc_date.localeCompare(b.stock_adjustment_header.doc_date) || a.stock_adjustment_header.doc_no.localeCompare(b.stock_adjustment_header.doc_no))
  const cols: RCol<SaLine>[] = [
    { header: 'Date', value: (r) => r.stock_adjustment_header.doc_date, fmt: 'date' },
    { header: 'Adjustment no.', value: (r) => r.stock_adjustment_header.doc_no, fmt: 'code', link: (r) => `/txn/adjustments/${r.stock_adjustment_header.id}` },
    { header: 'Type', value: (r) => ADJ_KINDS[r.stock_adjustment_header.kind] },
    { header: 'Godown', value: (r) => [r.stock_adjustment_header.godowns?.code, r.sub_locations?.code].filter(Boolean).join(' / ') },
    { header: 'Item', value: (r) => `${r.items?.code} ${r.items?.name}` },
    { header: 'System', value: (r) => r.system_qty, fmt: 'qty' },
    { header: 'Change', value: (r) => Number(r.qty_change), fmt: 'qty', className: (r) => (Number(r.qty_change) < 0 ? 'text-danger' : 'text-green-700') },
    { header: 'Value', value: (r) => Number(r.value ?? 0), fmt: 'money', total: true },
    { header: 'Reason', value: (r) => r.stock_adjustment_header.reason },
  ]
  return (
    <ReportPage iface="rpt_adjustments" title="Adjustment Register" description="Approved stock adjustments, line by line. Negative value is a loss at cost." subtitle={range.label}
      filters={<>{range.controls}<NativeSelect value={kind} onChange={(e) => setKind(e.target.value)} className="w-40" aria-label="Type"><option value="">All types</option>{Object.entries(ADJ_KINDS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</NativeSelect></>}
      columns={cols} rows={rows} isLoading={q.isLoading} error={q.error}
      searchText={(r) => `${r.stock_adjustment_header.doc_no} ${r.items?.code} ${r.items?.name} ${r.stock_adjustment_header.reason}`} rowKey={(r) => r.id} />
  )
}

/** Small summary card used above some reports. */
export function SummaryStrip({ items }: { items: [string, string][] }) {
  return (
    <Card className="mb-3"><CardContent className="flex flex-wrap gap-6 py-3 text-sm">
      {items.map(([k, v]) => <span key={k}><span className="text-slate-500">{k}</span> <b className="tabular-nums">{v}</b></span>)}
    </CardContent></Card>
  )
}
export { Badge }
