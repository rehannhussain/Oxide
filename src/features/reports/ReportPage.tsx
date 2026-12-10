import { useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useAuth } from '@/features/auth/AuthProvider'
import { PageHeader } from '@/components/layout/AppShell'
import { ListToolbar } from '@/components/ListToolbar'
import { Card } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { NativeSelect } from '@/components/ui/select'
import { Table, TBody, TD, TH, THead, TR } from '@/components/ui/table'
import { exportExcel, exportPdf } from '@/lib/export'
import { formatDate, formatQty } from '@/lib/utils'
import { useMyGodowns } from '@/features/purchase/lookups'

export type Fmt = 'text' | 'money' | 'qty' | 'date' | 'pct' | 'int' | 'code'
export interface RCol<T> {
  header: string
  value: (r: T) => string | number | null | undefined
  fmt?: Fmt
  /** Sum this column in the footer. */
  total?: boolean
  /** Link the cell to a page. */
  link?: (r: T) => string | null | undefined
  className?: (r: T) => string
}

const money = (n: number) => n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
export function fmtCell(v: unknown, fmt: Fmt = 'text'): string {
  if (v == null || v === '') return ''
  switch (fmt) {
    case 'money': return money(Number(v))
    case 'qty': return formatQty(Number(v))
    case 'date': return formatDate(String(v))
    case 'pct': return `${Number(v).toFixed(2)}%`
    case 'int': return String(Math.round(Number(v)))
    default: return String(v)
  }
}
const numeric = (f?: Fmt) => f === 'money' || f === 'qty' || f === 'pct' || f === 'int'

/** Sums the columns marked total. */
export function columnTotals<T>(cols: RCol<T>[], rows: T[]): (number | null)[] {
  return cols.map((c) => (c.total ? rows.reduce((s, r) => s + Number(c.value(r) ?? 0), 0) : null))
}

export const isoToday = () => {
  const d = new Date()
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 10)
}
export const monthStart = () => `${isoToday().slice(0, 8)}01`

/** Date-range filter state shared by most reports. */
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
/** Date range filter; ?from=&to= in the URL (e.g. from the assistant) set the starting range. */
export function useDateRange(from = monthStart(), to = isoToday()) {
  const [params] = useSearchParams()
  const pf = params.get('from')
  const pt = params.get('to')
  const [f, setF] = useState(pf && DATE_RE.test(pf) ? pf : from)
  const [t, setT] = useState(pt && DATE_RE.test(pt) ? pt : to)
  return {
    from: f, to: t,
    controls: (
      <>
        <Input type="date" value={f} onChange={(e) => setF(e.target.value)} className="w-38" aria-label="From date" />
        <Input type="date" value={t} onChange={(e) => setT(e.target.value)} className="w-38" aria-label="To date" />
      </>
    ),
    label: `${formatDate(f)} to ${formatDate(t)}`,
  }
}

/** Godown filter limited to the godowns the user may use. */
export function GodownFilter({ value, onChange, all = 'All godowns' }: { value: string; onChange: (v: string) => void; all?: string }) {
  const godowns = useMyGodowns()
  return (
    <NativeSelect value={value} onChange={(e) => onChange(e.target.value)} className="w-40" aria-label="Godown">
      <option value="">{all}</option>
      {godowns.data?.map((g) => <option key={g.id} value={g.id}>{g.code} · {g.name}</option>)}
    </NativeSelect>
  )
}

/** A report screen: filters, a searchable table with totals, Excel/PDF/print. */
export function ReportPage<T>({ iface, title, description, subtitle, filters, columns, rows, isLoading, error, searchText, rowKey, empty = 'Nothing found for these filters', before }: {
  iface: string
  title: string
  description?: string
  /** Shown on print and in the PDF title, e.g. the period. */
  subtitle?: string
  filters?: React.ReactNode
  columns: RCol<T>[]
  rows: T[] | undefined
  isLoading?: boolean
  error?: unknown
  /** Text the search box matches against. */
  searchText: (r: T) => string
  rowKey: (r: T, i: number) => string
  empty?: string
  before?: React.ReactNode
}) {
  const { shop, can } = useAuth()
  const [urlParams] = useSearchParams()
  const [search, setSearch] = useState(urlParams.get('q') ?? '')
  const shown = useMemo(() => {
    const term = search.trim().toLowerCase()
    return (rows ?? []).filter((r) => !term || searchText(r).toLowerCase().includes(term))
  }, [rows, search, searchText])
  const totals = columnTotals(columns, shown)
  const hasTotals = totals.some((t) => t != null)
  if (!shop) return null
  const exportCols = columns.map((c) => ({ header: c.header, value: (r: T) => {
    const v = c.value(r)
    return numeric(c.fmt) && v != null && v !== '' ? Number(v) : c.fmt === 'date' ? fmtCell(v, 'date') : (v as string | null | undefined)
  } }))
  const fullTitle = subtitle ? `${title} (${subtitle})` : title
  const fileName = title.toLowerCase().replace(/[^a-z0-9]+/g, '-')

  return (
    <div>
      <PageHeader title={title} description={description} />
      <div className="print-only mb-2 text-sm font-semibold">{shop.name} · {fullTitle}</div>
      {before}
      <Card>
        <div className="p-3 pb-0">
          <ListToolbar
            search={search}
            onSearch={setSearch}
            placeholder="Search"
            filters={filters}
            canExport={can(iface, 'export')}
            canPrint={can(iface, 'print')}
            onExcel={() => exportExcel({ title, columns: exportCols, rows: shown, fileName })}
            onPdf={() => exportPdf({ title: fullTitle, shopName: shop.name, columns: exportCols, rows: shown, fileName })}
          />
        </div>
        <div className="overflow-x-auto">
          <Table>
            <THead>
              <tr>{columns.map((c) => <TH key={c.header} className={numeric(c.fmt) ? 'text-right' : ''}>{c.header}</TH>)}</tr>
            </THead>
            <TBody>
              {isLoading && <TR><TD colSpan={columns.length} className="py-6 text-center text-slate-400">Loading…</TD></TR>}
              {Boolean(error) && <TR><TD colSpan={columns.length} className="py-6 text-center text-danger">{(error as Error).message}</TD></TR>}
              {!isLoading && !error && shown.length === 0 && <TR><TD colSpan={columns.length} className="py-6 text-center text-slate-400">{empty}</TD></TR>}
              {shown.map((r, i) => (
                <TR key={rowKey(r, i)} data-testid="report-row">
                  {columns.map((c) => {
                    const text = fmtCell(c.value(r), c.fmt)
                    const href = c.link?.(r)
                    return (
                      <TD key={c.header} className={`${numeric(c.fmt) ? 'text-right tabular-nums' : ''} ${c.fmt === 'code' ? 'whitespace-nowrap font-mono text-xs' : ''} ${c.fmt === 'date' ? 'whitespace-nowrap' : ''} ${c.className?.(r) ?? ''}`}>
                        {href ? <Link className="text-accent" to={href}>{text}</Link> : text}
                      </TD>
                    )
                  })}
                </TR>
              ))}
            </TBody>
            {hasTotals && shown.length > 0 && (
              <tfoot className="border-t border-slate-200 bg-slate-50 font-semibold" data-testid="report-totals">
                <tr>
                  {columns.map((c, i) => (
                    <td key={c.header} className={`px-3 py-2 ${numeric(c.fmt) ? 'text-right tabular-nums' : ''}`}>
                      {i === 0 ? `${shown.length} rows` : totals[i] != null ? fmtCell(totals[i], c.fmt) : ''}
                    </td>
                  ))}
                </tr>
              </tfoot>
            )}
          </Table>
        </div>
      </Card>
    </div>
  )
}
