import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { AlertTriangle, ArrowDownLeft, ArrowUpRight, Boxes, ClipboardList, PackageX, ShoppingCart, Truck } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { unwrap } from '@/lib/api'
import { useAuth } from '@/features/auth/AuthProvider'
import { PageHeader } from '@/components/layout/AppShell'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { formatAmount, formatDate, formatQty } from '@/lib/utils'

export interface DashboardData {
  sales?: { today: number; today_count: number; month: number; month_count: number }
  sales_trend?: { day: string; amount: number }[]
  top_items?: { code: string; name: string; qty: number; amount: number }[]
  purchases?: { today: number; month: number }
  money?: { received_today: number | null; paid_today: number | null }
  stock?: { value: number; low: number; out: number; over: number }
  receivables?: { total: number; overdue: number; customers_overdue: number }
  payables?: { total: number; overdue: number; due_7_days: number }
  pending?: { in_transit: number | null; adjustments: number | null; drafts: number }
}

const localToday = () => {
  const d = new Date()
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 10)
}

/** Nice round upper bound for an axis. */
export function niceMax(n: number): number {
  if (n <= 0) return 1
  const p = 10 ** Math.floor(Math.log10(n))
  const f = n / p
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p
}

function Tile({ label, value, sub, icon: Icon, to, tone }: { label: string; value: string; sub?: string; icon: React.ElementType; to?: string; tone?: 'danger' | 'warn' }) {
  const body = (
    <Card className={`h-full ${to ? 'transition hover:border-accent' : ''}`}>
      <CardContent className="flex items-start justify-between gap-3 pt-5">
        <div className="min-w-0">
          <p className="text-sm text-slate-500">{label}</p>
          <p className={`mt-1 truncate text-2xl font-semibold tabular-nums ${tone === 'danger' ? 'text-danger' : tone === 'warn' ? 'text-amber-700' : 'text-slate-900'}`}>{value}</p>
          {sub && <p className="mt-0.5 text-xs text-slate-500">{sub}</p>}
        </div>
        <Icon className="h-5 w-5 shrink-0 text-slate-400" aria-hidden />
      </CardContent>
    </Card>
  )
  return to ? <Link to={to} className="block" data-testid={`tile-${label}`}>{body}</Link> : <div data-testid={`tile-${label}`}>{body}</div>
}

/** Bar with 4px rounded top corners, anchored to the baseline. */
export function barPath(x: number, top: number, w: number, base: number): string {
  const r = Math.min(4, w / 2, base - top)
  return `M${x},${base} V${top + r} Q${x},${top} ${x + r},${top} H${x + w - r} Q${x + w},${top} ${x + w},${top + r} V${base} Z`
}

/** Daily sales, last 30 days: one series, so one hue and no legend; hover shows the day's figure. */
function SalesTrend({ data, currency }: { data: { day: string; amount: number }[]; currency: string }) {
  const [hover, setHover] = useState<number | null>(null)
  const W = 720, H = 200, padL = 56, padB = 24, padT = 8
  const max = niceMax(Math.max(...data.map((d) => Number(d.amount)), 0))
  const step = (W - padL) / data.length
  const bw = Math.max(4, step - 2)
  const y = (v: number) => padT + (H - padT - padB) * (1 - v / max)
  const ticks = [0, max / 2, max]
  const total = data.reduce((s, d) => s + Number(d.amount), 0)
  const h = hover == null ? null : data[hover]
  return (
    <div>
      <div className="mb-2 flex items-baseline justify-between text-sm">
        <span className="text-slate-500">30-day total <b className="text-slate-900 tabular-nums">{formatAmount(total, currency)}</b></span>
        <span className="h-5 text-slate-600 tabular-nums" aria-live="polite">{h ? `${formatDate(h.day)}: ${formatAmount(Number(h.amount), currency)}` : ''}</span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label="Daily sales for the last 30 days" onMouseLeave={() => setHover(null)}>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={padL} x2={W} y1={y(t)} y2={y(t)} stroke="#e2e8f0" strokeWidth={1} />
            <text x={padL - 6} y={y(t) + 4} textAnchor="end" fontSize={11} fill="#64748b">{t >= 1000 ? `${t / 1000}k` : t}</text>
          </g>
        ))}
        {data.map((d, i) => {
          const v = Number(d.amount)
          const x = padL + i * step + (step - bw) / 2
          const top = y(v)
          const hgt = Math.max(0, H - padB - top)
          return (
            <g key={d.day} onMouseEnter={() => setHover(i)}>
              <rect x={padL + i * step} y={padT} width={step} height={H - padT - padB} fill="transparent" />
              {hgt > 0 && <path d={barPath(x, top, bw, H - padB)}
                fill="#2563eb" opacity={hover == null || hover === i ? 1 : 0.55} />}
              {(data.length - 1 - i) % 7 === 0 && (
                <text x={i === data.length - 1 ? W : padL + i * step + step / 2} y={H - 6} textAnchor={i === data.length - 1 ? 'end' : 'middle'} fontSize={11} fill="#64748b">{formatDate(d.day).slice(0, 6)}</text>
              )}
            </g>
          )
        })}
        <line x1={padL} x2={W} y1={H - padB} y2={H - padB} stroke="#94a3b8" strokeWidth={1} />
      </svg>
    </div>
  )
}

export function DashboardPage() {
  const { shop, settings, profile } = useAuth()
  const currency = settings?.currency ?? 'PKR'
  const today = localToday()
  const { data, isLoading, error } = useQuery({
    queryKey: ['dashboard', shop?.id, today],
    enabled: Boolean(shop),
    refetchInterval: 120_000,
    queryFn: async () => unwrap(await supabase.rpc('dashboard_summary', { p_today: today })) as DashboardData,
  })
  if (!shop) return null
  const d = data ?? {}
  const amt = (n: number | null | undefined) => formatAmount(Number(n ?? 0), currency)
  const topMax = Math.max(...(d.top_items ?? []).map((t) => Number(t.amount)), 1)

  return (
    <div>
      <PageHeader title="Dashboard" description={`${shop.name} · ${formatDate(today)}${profile ? ` · Welcome, ${profile.full_name}` : ''}`} />
      {isLoading && <p className="text-slate-500">Loading…</p>}
      {error && <p className="text-danger">{(error as Error).message}</p>}
      {data && (
        <>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {d.sales && <Tile label="Sales today" value={amt(d.sales.today)} sub={`${d.sales.today_count} invoices · month ${amt(d.sales.month)}`} icon={ShoppingCart} to="/txn/sales-invoices" />}
            {d.purchases && <Tile label="Purchases today" value={amt(d.purchases.today)} sub={`Month ${amt(d.purchases.month)}`} icon={Truck} to="/txn/grn" />}
            {d.money?.received_today != null && <Tile label="Received today" value={amt(d.money.received_today)} icon={ArrowDownLeft} to="/txn/customer-receipts" />}
            {d.money?.paid_today != null && <Tile label="Paid today" value={amt(d.money.paid_today)} icon={ArrowUpRight} to="/txn/supplier-payments" />}
            {d.stock && <Tile label="Stock value" value={amt(d.stock.value)} sub="At moving average cost" icon={Boxes} to="/reports/current-stock" />}
            {d.stock && (
              <Tile label="Low / out of stock" value={`${d.stock.low} / ${d.stock.out}`} sub={d.stock.over ? `${d.stock.over} above max level` : 'Against min levels per godown'}
                icon={PackageX} to="/reports/low-stock" tone={d.stock.out > 0 ? 'danger' : d.stock.low > 0 ? 'warn' : undefined} />
            )}
            {d.receivables && <Tile label="Receivables" value={amt(d.receivables.total)} sub={`${amt(d.receivables.overdue)} overdue · ${d.receivables.customers_overdue} customers`} icon={AlertTriangle} to="/reports/receivables-aging" tone={d.receivables.overdue > 0 ? 'warn' : undefined} />}
            {d.payables && <Tile label="Payables" value={amt(d.payables.total)} sub={`${amt(d.payables.overdue)} overdue · ${amt(d.payables.due_7_days)} due in 7 days`} icon={AlertTriangle} to="/reports/payables-aging" tone={d.payables.overdue > 0 ? 'warn' : undefined} />}
            {d.pending && (
              <Tile label="Waiting" value={String(Number(d.pending.drafts) + Number(d.pending.in_transit ?? 0))}
                sub={[`${d.pending.drafts} drafts`, d.pending.in_transit != null && `${d.pending.in_transit} in transit`, d.pending.adjustments != null && `${d.pending.adjustments} adjustments to approve`].filter(Boolean).join(' · ')}
                icon={ClipboardList} />
            )}
          </div>

          {d.sales_trend && (
            <div className="mt-4 grid gap-4 xl:grid-cols-[2fr_1fr]">
              <Card>
                <CardHeader className="pb-1"><CardTitle>Daily sales, last 30 days</CardTitle></CardHeader>
                <CardContent><SalesTrend data={d.sales_trend} currency={currency} /></CardContent>
              </Card>
              <Card>
                <CardHeader className="pb-1"><CardTitle>Top items, last 30 days</CardTitle></CardHeader>
                <CardContent>
                  {!d.top_items?.length && <p className="text-sm text-slate-400">No sales in the last 30 days.</p>}
                  <ul className="space-y-2.5">
                    {d.top_items?.map((t) => (
                      <li key={t.code} className="text-sm" data-testid="top-item">
                        <div className="flex justify-between gap-2">
                          <span className="truncate"><span className="font-mono text-xs text-slate-500">{t.code}</span> {t.name}</span>
                          <span className="shrink-0 tabular-nums">{formatAmount(Number(t.amount), currency)}</span>
                        </div>
                        <div className="mt-1 h-1.5 rounded-full bg-slate-100"><div className="h-1.5 rounded-full bg-accent" style={{ width: `${(Number(t.amount) / topMax) * 100}%` }} /></div>
                        <p className="mt-0.5 text-xs text-slate-500">{formatQty(Number(t.qty))} sold</p>
                      </li>
                    ))}
                  </ul>
                </CardContent>
              </Card>
            </div>
          )}
        </>
      )}
    </div>
  )
}
