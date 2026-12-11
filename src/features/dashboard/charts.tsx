import { useState } from 'react'
import { formatAmount } from '@/lib/utils'
import { monthLabel } from './range'

// Categorical slots 1 and 2 (blue, orange), always in this order: sales, then purchases.
const SERIES = { sales: '#257de0', purchases: '#f47230' } as const
const GRID = '#e2e8f0'
const AXIS = '#94a3b8'
const INK2 = '#64748b'

function niceMax(n: number): number {
  if (n <= 0) return 1
  const p = 10 ** Math.floor(Math.log10(n))
  const f = n / p
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p
}
const short = (n: number) => (n >= 1e6 ? `${+(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${+(n / 1e3).toFixed(1)}k` : String(n))

/** Bar with 4px rounded top corners, anchored to the baseline. */
function vbar(x: number, top: number, w: number, base: number): string {
  const r = Math.min(4, w / 2, base - top)
  return `M${x},${base} V${top + r} Q${x},${top} ${x + r},${top} H${x + w - r} Q${x + w},${top} ${x + w},${top + r} V${base} Z`
}

function Legend({ items }: { items: { label: string; color: string }[] }) {
  return (
    <div className="flex flex-wrap gap-4 text-xs text-slate-600">
      {items.map((i) => (
        <span key={i.label} className="inline-flex items-center gap-1.5">
          <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: i.color }} aria-hidden />{i.label}
        </span>
      ))}
    </div>
  )
}

export interface MonthRow { month: string; sales: number | null; purchases: number | null }

/** Sales vs purchases per month: grouped bars on one axis, legend above, hover shows the month. */
export function MonthlyChart({ data, currency }: { data: MonthRow[]; currency: string }) {
  const [hover, setHover] = useState<number | null>(null)
  const hasS = data.some((d) => d.sales != null)
  const hasP = data.some((d) => d.purchases != null)
  const keys = [hasS && 'sales', hasP && 'purchases'].filter(Boolean) as ('sales' | 'purchases')[]
  const W = 720, H = 220, padL = 52, padB = 24, padT = 8
  const max = niceMax(Math.max(0, ...data.flatMap((d) => keys.map((k) => Number(d[k] ?? 0)))))
  const step = (W - padL) / data.length
  const gap = 2
  const bw = Math.max(3, Math.min(18, (step * 0.7 - gap * (keys.length - 1)) / keys.length))
  const groupW = bw * keys.length + gap * (keys.length - 1)
  const y = (v: number) => padT + (H - padT - padB) * (1 - v / max)
  const h = hover == null ? null : data[hover]
  const label = (k: 'sales' | 'purchases') => (k === 'sales' ? 'Sales' : 'Purchases')
  return (
    <div>
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
        <Legend items={keys.map((k) => ({ label: label(k), color: SERIES[k] }))} />
        <span className="h-5 text-sm text-slate-600 tabular-nums" aria-live="polite" data-testid="monthly-hover">
          {h ? `${monthLabel(h.month)}: ${keys.map((k) => `${label(k)} ${formatAmount(Number(h[k] ?? 0), currency)}`).join(' · ')}` : ''}
        </span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label="Sales and purchases per month for the last 12 months" onMouseLeave={() => setHover(null)}>
        {[0, max / 2, max].map((t) => (
          <g key={t}>
            <line x1={padL} x2={W} y1={y(t)} y2={y(t)} stroke={GRID} strokeWidth={1} />
            <text x={padL - 6} y={y(t) + 4} textAnchor="end" fontSize={11} fill={INK2}>{short(t)}</text>
          </g>
        ))}
        {data.map((d, i) => {
          const x0 = padL + i * step + (step - groupW) / 2
          return (
            <g key={d.month} onMouseEnter={() => setHover(i)} data-testid="month-group">
              <rect x={padL + i * step} y={padT} width={step} height={H - padT - padB} fill={hover === i ? '#f1f5f9' : 'transparent'} />
              {keys.map((k, j) => {
                const v = Number(d[k] ?? 0)
                const top = y(v)
                return v > 0 ? <path key={k} d={vbar(x0 + j * (bw + gap), top, bw, H - padB)} fill={SERIES[k]} /> : null
              })}
              <text x={padL + i * step + step / 2} y={H - 6} textAnchor="middle" fontSize={11} fill={INK2}>{monthLabel(d.month).slice(0, 3)}</text>
            </g>
          )
        })}
        <line x1={padL} x2={W} y1={H - padB} y2={H - padB} stroke={AXIS} strokeWidth={1} />
      </svg>
      <table className="sr-only">
        <caption>Sales and purchases per month</caption>
        <thead><tr><th>Month</th>{keys.map((k) => <th key={k}>{label(k)}</th>)}</tr></thead>
        <tbody>{data.map((d) => <tr key={d.month}><td>{monthLabel(d.month)}</td>{keys.map((k) => <td key={k}>{formatAmount(Number(d[k] ?? 0), currency)}</td>)}</tr>)}</tbody>
      </table>
    </div>
  )
}

/** One series of horizontal bars, largest first, each labelled with its value and share. HTML, so text stays readable at any width. */
export function HBarChart({ rows, currency, label, testId }: { rows: { name: string; value: number }[]; currency: string; label: string; testId?: string }) {
  if (!rows.length) return <p className="text-sm text-slate-400">No stock yet.</p>
  const max = Math.max(...rows.map((r) => Number(r.value)), 1)
  const total = rows.reduce((s, r) => s + Number(r.value), 0)
  return (
    <ul className="space-y-2.5" aria-label={label} data-testid={testId}>
      {rows.map((r) => {
        const pct = total ? Math.round((Number(r.value) / total) * 100) : 0
        return (
          <li key={r.name} className="group text-sm" title={`${r.name}: ${formatAmount(Number(r.value), currency)} (${pct}% of stock value)`}>
            <div className="flex justify-between gap-2">
              <span className="truncate text-slate-900">{r.name}</span>
              <span className="shrink-0 tabular-nums text-slate-700">{formatAmount(Number(r.value), currency)} <span className="text-slate-500">· {pct}%</span></span>
            </div>
            <div className="mt-1 h-2 rounded-r bg-slate-100">
              <div className="h-2 rounded-r group-hover:opacity-80" style={{ width: `${Math.max((Number(r.value) / max) * 100, Number(r.value) > 0 ? 1 : 0)}%`, background: SERIES.sales }} />
            </div>
          </li>
        )
      })}
    </ul>
  )
}
