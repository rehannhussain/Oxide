import { formatAmount, formatDate, formatQty } from '@/lib/utils'
import { can } from '@/lib/permissions'

describe('formatting', () => {
  it('formats dates as DD-MMM-YYYY', () => {
    expect(formatDate('2026-12-09T10:00:00')).toBe('09-Dec-2026')
    expect(formatDate(null)).toBe('')
  })
  it('formats amounts with 2 decimals and currency', () => {
    expect(formatAmount(1234.5)).toBe('PKR 1,234.50')
  })
  it('formats quantities with 3 decimals', () => {
    expect(formatQty(2)).toBe('2.000')
  })
})

describe('can()', () => {
  const perms = { grn: { view: true, post: true }, items: { view: true } }
  it('grants only listed rights', () => {
    expect(can(perms, 'grn', 'post')).toBe(true)
    expect(can(perms, 'items', 'edit')).toBe(false)
    expect(can(perms, 'users')).toBe(false)
    expect(can(undefined, 'grn')).toBe(false)
  })
})
