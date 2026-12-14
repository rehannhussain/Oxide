import { describe, expect, it } from 'vitest'
import { isoDateInPk } from '@/lib/dates'

describe('Pakistan dates', () => {
  it('uses Pakistan time, not UTC', () => {
    // 20:30 UTC on 13 Dec is 01:30 on 14 Dec in Karachi (UTC+5).
    expect(isoDateInPk(new Date('2026-12-13T20:30:00Z'))).toBe('2026-12-14')
    // 18:59 UTC is still 23:59 on the same day in Karachi.
    expect(isoDateInPk(new Date('2026-12-13T18:59:00Z'))).toBe('2026-12-13')
  })
})
