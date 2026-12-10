import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import { unwrap } from '@/lib/api'
import { useAuth } from '@/features/auth/AuthProvider'
import { PageHeader } from '@/components/layout/AppShell'
import { ListToolbar } from '@/components/ListToolbar'
import { Card } from '@/components/ui/card'
import { Table, TBody, TD, TH, THead, TR } from '@/components/ui/table'
import { Badge } from '@/components/ui/badge'
import { NativeSelect } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { useCategories } from '@/features/masters/lookups'
import { useMyGodowns } from '@/features/purchase/lookups'
import { exportExcel, exportPdf, type ExportColumn } from '@/lib/export'
import { formatAmount, formatQty } from '@/lib/utils'

export interface StockRow {
  item_id: string
  item_code: string
  item_name: string
  brand: string | null
  category_id: string | null
  category_name: string | null
  uom: string | null
  godown_id: string
  godown_code: string
  godown_name: string
  sub_location_id: string | null
  sub_location_code: string | null
  qty: number
  avg_cost: number
  value: number
  min_level: number | null
  max_level: number | null
  reorder_qty: number | null
}
export type StockStatus = 'out' | 'low' | 'over' | 'ok'

/** Stock status against the godown's reorder levels. */
export function stockStatus(qty: number, min: number | null, max: number | null): StockStatus {
  if (qty <= 0) return 'out'
  if (min && qty < min) return 'low'
  if (max && qty > max) return 'over'
  return 'ok'
}
const STATUS: Record<StockStatus, { label: string; variant: 'danger' | 'warn' | 'info' | 'ok' }> = {
  out: { label: 'Out of stock', variant: 'danger' },
  low: { label: 'Low', variant: 'warn' },
  over: { label: 'Over max', variant: 'info' },
  ok: { label: 'OK', variant: 'ok' },
}

/** Adds up rack rows into one row per item per godown. */
export function groupByGodown(rows: StockRow[]): StockRow[] {
  const map = new Map<string, StockRow>()
  for (const r of rows) {
    const k = `${r.item_id}|${r.godown_id}`
    const cur = map.get(k)
    if (cur) {
      cur.qty = Number(cur.qty) + Number(r.qty)
      cur.value = Math.round((Number(cur.value) + Number(r.value)) * 100) / 100
    } else map.set(k, { ...r, qty: Number(r.qty), value: Number(r.value), sub_location_id: null, sub_location_code: null })
  }
  return [...map.values()]
}

export function CurrentStockPage() {
  const { shop, can, settings } = useAuth()
  const currency = settings?.currency ?? 'PKR'
  const godowns = useMyGodowns()
  const categories = useCategories()
  const [search, setSearch] = useState('')
  const [godown, setGodown] = useState('')
  const [category, setCategory] = useState('')
  const [statusFilter, setStatusFilter] = useState('')
  const [racks, setRacks] = useState(false)
  const [hideZero, setHideZero] = useState(true)

  const { data, isLoading, error } = useQuery({
    queryKey: ['v_current_stock', shop?.id, godown, category],
    enabled: Boolean(shop),
    queryFn: async () => {
      let q = supabase.from('v_current_stock').select('*').eq('shop_id', shop!.id)
      if (godown) q = q.eq('godown_id', godown)
      if (category) q = q.eq('category_id', category)
      return (unwrap(await q.order('item_code').order('godown_code').limit(10000)) as StockRow[]).map((r) => ({
        ...r, qty: Number(r.qty), value: Number(r.value), avg_cost: Number(r.avg_cost),
        min_level: r.min_level == null ? null : Number(r.min_level), max_level: r.max_level == null ? null : Number(r.max_level),
      }))
    },
  })

  // Reorder levels are per godown, so status always uses the godown total, even on rack rows.
  const godownQty = useMemo(() => new Map(groupByGodown(data ?? []).map((r) => [`${r.item_id}|${r.godown_id}`, r.qty])), [data])
  const statusOf = (r: StockRow) => stockStatus(godownQty.get(`${r.item_id}|${r.godown_id}`) ?? r.qty, r.min_level, r.max_level)
  const rows = useMemo(() => {
    const base = racks ? (data ?? []) : groupByGodown(data ?? [])
    const term = search.trim().toLowerCase()
    return base.filter((r) =>
      (!hideZero || r.qty !== 0)
      && (!term || r.item_code.toLowerCase().includes(term) || r.item_name.toLowerCase().includes(term) || (r.brand ?? '').toLowerCase().includes(term))
      && (!statusFilter || statusOf(r) === statusFilter))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, racks, hideZero, search, statusFilter, godownQty])
  const total = rows.reduce((a, r) => ({ qty: a.qty + r.qty, value: a.value + r.value }), { qty: 0, value: 0 })

  const exportCols: ExportColumn<StockRow>[] = [
    { header: 'Item code', value: (r) => r.item_code },
    { header: 'Item', value: (r) => r.item_name },
    { header: 'Category', value: (r) => r.category_name },
    { header: 'Godown', value: (r) => r.godown_code },
    ...(racks ? [{ header: 'Rack', value: (r: StockRow) => r.sub_location_code ?? '' }] : []),
    { header: 'Qty', value: (r) => r.qty },
    { header: 'Unit', value: (r) => r.uom },
    { header: 'Avg cost', value: (r) => r.avg_cost },
    { header: 'Value', value: (r) => r.value },
    { header: 'Min', value: (r) => r.min_level ?? '' },
    { header: 'Status', value: (r) => STATUS[statusOf(r)].label },
  ]
  if (!shop) return null

  return (
    <div>
      <PageHeader title="Current Stock" description={`Quantity on hand by ${racks ? 'godown and rack' : 'godown'}, valued at moving average cost.`} />
      <div className="print-only mb-2 text-sm font-semibold">{shop.name} · Current Stock</div>
      <Card>
        <div className="p-3 pb-0">
          <ListToolbar
            search={search}
            onSearch={setSearch}
            placeholder="Item code, name or brand"
            filters={
              <>
                <NativeSelect value={godown} onChange={(e) => setGodown(e.target.value)} className="w-40" aria-label="Godown">
                  <option value="">All godowns</option>
                  {godowns.data?.map((g) => <option key={g.id} value={g.id}>{g.code} · {g.name}</option>)}
                </NativeSelect>
                <NativeSelect value={category} onChange={(e) => setCategory(e.target.value)} className="w-40" aria-label="Category">
                  <option value="">All categories</option>
                  {categories.data?.filter((c) => !c.parent_id).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </NativeSelect>
                <NativeSelect value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="w-36" aria-label="Stock status">
                  <option value="">Any status</option>
                  <option value="low">Low</option>
                  <option value="out">Out of stock</option>
                  <option value="over">Over max</option>
                  <option value="ok">OK</option>
                </NativeSelect>
                <label className="flex items-center gap-2 text-sm"><Switch checked={racks} onCheckedChange={setRacks} aria-label="Show racks" /> Racks</label>
                <label className="flex items-center gap-2 text-sm"><Switch checked={hideZero} onCheckedChange={setHideZero} aria-label="Hide zero stock" /> Hide zero</label>
              </>
            }
            canExport={can('rpt_current_stock', 'export')}
            canPrint={can('rpt_current_stock', 'print')}
            onExcel={() => exportExcel({ title: 'Current Stock', columns: exportCols, rows, fileName: 'current-stock' })}
            onPdf={() => exportPdf({ title: 'Current Stock', shopName: shop.name, columns: exportCols, rows, fileName: 'current-stock' })}
          />
        </div>
        <Table>
          <THead>
            <tr>
              <TH>Item</TH><TH>Category</TH><TH>Godown</TH>{racks && <TH>Rack</TH>}
              <TH className="text-right">Qty</TH><TH className="text-right">Avg cost</TH><TH className="text-right">Value</TH>
              <TH className="text-right">Min</TH><TH>Status</TH>
            </tr>
          </THead>
          <TBody>
            {isLoading && <TR><TD colSpan={9} className="py-6 text-center text-slate-400">Loading…</TD></TR>}
            {error && <TR><TD colSpan={9} className="py-6 text-center text-danger">{(error as Error).message}</TD></TR>}
            {!isLoading && rows.length === 0 && <TR><TD colSpan={9} className="py-6 text-center text-slate-400">No stock found</TD></TR>}
            {rows.map((r) => {
              const st = STATUS[statusOf(r)]
              return (
                <TR key={`${r.item_id}|${r.godown_id}|${r.sub_location_id ?? ''}`} data-testid="stock-row">
                  <TD><span className="whitespace-nowrap font-mono text-xs text-slate-500">{r.item_code}</span> {r.item_name}</TD>
                  <TD>{r.category_name}</TD>
                  <TD>{r.godown_code}</TD>
                  {racks && <TD>{r.sub_location_code ?? '—'}</TD>}
                  <TD className="text-right tabular-nums">{formatQty(r.qty)} <span className="text-xs text-slate-400">{r.uom}</span></TD>
                  <TD className="text-right tabular-nums">{r.avg_cost.toFixed(2)}</TD>
                  <TD className="text-right tabular-nums">{r.value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</TD>
                  <TD className="text-right tabular-nums">{r.min_level ? formatQty(r.min_level) : ''}</TD>
                  <TD><Badge variant={st.variant}>{st.label}</Badge></TD>
                </TR>
              )
            })}
          </TBody>
          {rows.length > 0 && (
            <tfoot className="border-t border-slate-200 bg-slate-50 font-semibold">
              <tr>
                <td className="px-3 py-2" colSpan={racks ? 4 : 3}>{rows.length} rows</td>
                <td className="px-3 py-2 text-right tabular-nums">{formatQty(total.qty)}</td>
                <td />
                <td className="px-3 py-2 text-right tabular-nums" data-testid="stock-total-value">{formatAmount(total.value, currency)}</td>
                <td colSpan={2} />
              </tr>
            </tfoot>
          )}
        </Table>
      </Card>
    </div>
  )
}
