export type RangeKey = 'today' | 'week' | 'month' | 'last_month' | 'year' | 'custom'

export const RANGE_LABELS: Record<RangeKey, string> = {
  today: 'Today',
  week: 'This week',
  month: 'This month',
  last_month: 'Last month',
  year: 'Last 12 months',
  custom: 'Custom',
}

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const parse = (s: string) => {
  const [y, m, d] = s.split('-').map(Number)
  return new Date(y, m - 1, d)
}

/** From/to dates (YYYY-MM-DD) for a preset, relative to `today`. Weeks start on Monday. */
export function rangeFor(key: Exclude<RangeKey, 'custom'>, today: string): { from: string; to: string } {
  const t = parse(today)
  switch (key) {
    case 'today':
      return { from: today, to: today }
    case 'week': {
      const back = (t.getDay() + 6) % 7
      return { from: iso(new Date(t.getFullYear(), t.getMonth(), t.getDate() - back)), to: today }
    }
    case 'month':
      return { from: iso(new Date(t.getFullYear(), t.getMonth(), 1)), to: today }
    case 'last_month':
      return { from: iso(new Date(t.getFullYear(), t.getMonth() - 1, 1)), to: iso(new Date(t.getFullYear(), t.getMonth(), 0)) }
    case 'year':
      return { from: iso(new Date(t.getFullYear(), t.getMonth() - 11, 1)), to: today }
  }
}

/** "2026-12" -> "Dec 26" */
export function monthLabel(ym: string): string {
  const [y, m] = ym.split('-').map(Number)
  return `${new Date(y, m - 1, 1).toLocaleString('en-GB', { month: 'short' })} ${String(y).slice(2)}`
}

/** Keeps the largest `keep` rows and folds the rest into one "Other" row. */
export function foldOther<T extends { name: string; value: number }>(rows: T[], keep = 6): { name: string; value: number }[] {
  const sorted = [...rows].sort((a, b) => Number(b.value) - Number(a.value))
  if (sorted.length <= keep + 1) return sorted.map((r) => ({ name: r.name, value: Number(r.value) }))
  const head = sorted.slice(0, keep).map((r) => ({ name: r.name, value: Number(r.value) }))
  const rest = sorted.slice(keep).reduce((s, r) => s + Number(r.value), 0)
  return [...head, { name: `Other (${sorted.length - keep})`, value: rest }]
}
