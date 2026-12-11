import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { FileDown, FileSpreadsheet, LogIn } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { unwrap } from '@/lib/api'
import { useAuth } from '@/features/auth/AuthProvider'
import { PageHeader } from '@/components/layout/AppShell'
import { Card } from '@/components/ui/card'
import { Table, TBody, TD, TH, THead, TR } from '@/components/ui/table'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { NativeSelect } from '@/components/ui/select'
import { exportExcel, exportPdf, type ExportColumn } from '@/lib/export'
import { formatAmount, formatDate } from '@/lib/utils'
import { RANGE_LABELS, rangeFor, type RangeKey } from '@/features/dashboard/range'

export interface ShopSummary {
  shop_id: string
  code: string
  name: string
  status: string
  sales: number
  sales_count: number
  purchases: number
  stock_value: number
  receivables: number
  payables: number
  low_stock: number
  users: number
}

const localToday = () => {
  const d = new Date()
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 10)
}
const NUMERIC = ['sales', 'purchases', 'stock_value', 'receivables', 'payables'] as const

/** Super Admin: every shop side by side for a period, with totals. Amounts are in each shop's own currency. */
export function AllShopsPage() {
  const { refresh } = useAuth()
  const qc = useQueryClient()
  const navigate = useNavigate()
  const today = localToday()
  const [rangeKey, setRangeKey] = useState<RangeKey>('month')
  const [custom, setCustom] = useState(() => rangeFor('month', today))
  const range = rangeKey === 'custom' ? custom : rangeFor(rangeKey, today)
  const ok = Boolean(range.from && range.to && range.from <= range.to)
  const { data = [], isLoading, error } = useQuery({
    queryKey: ['all_shops', range.from, range.to],
    enabled: ok,
    queryFn: async () => unwrap(await supabase.rpc('all_shops_summary', { p_from: range.from, p_to: range.to })) as ShopSummary[],
  })
  const totals = Object.fromEntries(NUMERIC.map((k) => [k, data.reduce((s, r) => s + Number(r[k]), 0)])) as Record<(typeof NUMERIC)[number], number>
  const amt = (n: number) => formatAmount(Number(n), '')

  const enter = async (s: ShopSummary) => {
    const { error: e } = await supabase.rpc('switch_shop', { p_shop: s.shop_id })
    if (e) return toast.error(e.message)
    await refresh()
    qc.invalidateQueries()
    navigate('/')
  }

  const columns: ExportColumn<ShopSummary>[] = [
    { header: 'Code', value: (r) => r.code }, { header: 'Shop', value: (r) => r.name }, { header: 'Status', value: (r) => r.status },
    { header: 'Sales', value: (r) => Number(r.sales).toFixed(2) }, { header: 'Invoices', value: (r) => r.sales_count },
    { header: 'Purchases', value: (r) => Number(r.purchases).toFixed(2) }, { header: 'Stock value', value: (r) => Number(r.stock_value).toFixed(2) },
    { header: 'Receivables', value: (r) => Number(r.receivables).toFixed(2) }, { header: 'Payables', value: (r) => Number(r.payables).toFixed(2) },
    { header: 'Low stock', value: (r) => r.low_stock }, { header: 'Users', value: (r) => r.users },
  ]
  const title = `All shops, ${formatDate(range.from)} to ${formatDate(range.to)}`

  return (
    <div>
      <PageHeader title="All shops" description="Every shop side by side. Open a shop to work in it." />
      <Card className="p-4">
        <div className="mb-4 flex flex-wrap items-end gap-3">
          <div className="space-y-1">
            <label htmlFor="all-range" className="text-sm text-slate-500">Period</label>
            <NativeSelect id="all-range" value={rangeKey} className="w-44" onChange={(e) => {
              const k = e.target.value as RangeKey
              if (k === 'custom') setCustom(range)
              setRangeKey(k)
            }}>
              {(Object.keys(RANGE_LABELS) as RangeKey[]).map((k) => <option key={k} value={k}>{RANGE_LABELS[k]}</option>)}
            </NativeSelect>
          </div>
          {rangeKey === 'custom' && (
            <>
              <Input aria-label="From" type="date" value={custom.from} onChange={(e) => setCustom((c) => ({ ...c, from: e.target.value }))} className="w-40" />
              <Input aria-label="To" type="date" value={custom.to} onChange={(e) => setCustom((c) => ({ ...c, to: e.target.value }))} className="w-40" />
            </>
          )}
          <p className="pb-2 text-sm text-slate-500">{ok ? `${formatDate(range.from)} – ${formatDate(range.to)}` : 'The start date must be on or before the end date.'}</p>
          <div className="ml-auto flex gap-2">
            <Button variant="outline" size="sm" disabled={!data.length} onClick={() => exportExcel({ title, columns, rows: data, fileName: 'all-shops' })}><FileSpreadsheet className="h-4 w-4" /> Excel</Button>
            <Button variant="outline" size="sm" disabled={!data.length} onClick={() => exportPdf({ title, columns, rows: data, fileName: 'all-shops' })}><FileDown className="h-4 w-4" /> PDF</Button>
          </div>
        </div>
        {isLoading && <p className="text-slate-500">Loading…</p>}
        {error && <p className="text-danger">{(error as Error).message}</p>}
        <div className="overflow-x-auto">
          <Table>
            <THead>
              <TR>
                <TH>Shop</TH><TH className="text-right">Sales</TH><TH className="text-right">Purchases</TH><TH className="text-right">Stock value</TH>
                <TH className="text-right">Receivables</TH><TH className="text-right">Payables</TH><TH className="text-right">Low stock</TH><TH className="text-right">Users</TH><TH />
              </TR>
            </THead>
            <TBody>
              {data.map((r) => (
                <TR key={r.shop_id} data-testid="shop-row">
                  <TD>
                    <span className="font-mono text-xs text-slate-500">{r.code}</span> <span className="font-medium">{r.name}</span>
                    {r.status !== 'active' && <Badge className="ml-2" variant="neutral">{r.status}</Badge>}
                  </TD>
                  <TD className="text-right tabular-nums">{amt(r.sales)}<div className="text-xs text-slate-500">{r.sales_count} invoices</div></TD>
                  <TD className="text-right tabular-nums">{amt(r.purchases)}</TD>
                  <TD className="text-right tabular-nums">{amt(r.stock_value)}</TD>
                  <TD className="text-right tabular-nums">{amt(r.receivables)}</TD>
                  <TD className="text-right tabular-nums">{amt(r.payables)}</TD>
                  <TD className={`text-right tabular-nums ${Number(r.low_stock) > 0 ? 'text-amber-700' : ''}`}>{r.low_stock}</TD>
                  <TD className="text-right tabular-nums">{r.users}</TD>
                  <TD className="text-right">
                    <Button size="sm" variant="outline" onClick={() => enter(r)} aria-label={`Open ${r.name}`}><LogIn className="h-4 w-4" /> Open</Button>
                  </TD>
                </TR>
              ))}
              {data.length > 1 && (
                <TR className="font-semibold" data-testid="shops-total">
                  <TD>Total ({data.length} shops)</TD>
                  {NUMERIC.map((k) => <TD key={k} className="text-right tabular-nums">{amt(totals[k])}</TD>)}
                  <TD className="text-right tabular-nums">{data.reduce((s, r) => s + Number(r.low_stock), 0)}</TD>
                  <TD className="text-right tabular-nums">{data.reduce((s, r) => s + Number(r.users), 0)}</TD>
                  <TD />
                </TR>
              )}
            </TBody>
          </Table>
        </div>
        <p className="mt-3 text-xs text-slate-500">Receivables and payables are balances at the end of the period. Stock value is today's, at moving average cost.</p>
      </Card>
    </div>
  )
}
