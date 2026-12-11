import { describe, expect, it } from 'vitest'
import { foldOther, monthLabel, rangeFor } from '@/features/dashboard/range'

describe('dashboard date ranges', () => {
  // 2026-12-11 is a Friday.
  it('works out each preset', () => {
    expect(rangeFor('today', '2026-12-11')).toEqual({ from: '2026-12-11', to: '2026-12-11' })
    expect(rangeFor('week', '2026-12-11')).toEqual({ from: '2026-12-07', to: '2026-12-11' })
    expect(rangeFor('week', '2026-12-07')).toEqual({ from: '2026-12-07', to: '2026-12-07' })
    expect(rangeFor('week', '2026-12-13')).toEqual({ from: '2026-12-07', to: '2026-12-13' })
    expect(rangeFor('month', '2026-12-11')).toEqual({ from: '2026-12-01', to: '2026-12-11' })
    expect(rangeFor('last_month', '2026-12-11')).toEqual({ from: '2026-11-01', to: '2026-11-30' })
    expect(rangeFor('last_month', '2026-01-15')).toEqual({ from: '2025-12-01', to: '2025-12-31' })
    expect(rangeFor('year', '2026-12-11')).toEqual({ from: '2026-01-01', to: '2026-12-11' })
  })

  it('labels months and folds small categories into Other', () => {
    expect(monthLabel('2026-03')).toBe('Mar 26')
    const rows = 'abcdefghi'.split('').map((n, i) => ({ name: n, value: 100 - i }))
    const out = foldOther(rows, 6)
    expect(out).toHaveLength(7)
    expect(out[6]).toEqual({ name: 'Other (3)', value: 94 + 93 + 92 })
    expect(foldOther(rows.slice(0, 7), 6)).toHaveLength(7)
  })
})
