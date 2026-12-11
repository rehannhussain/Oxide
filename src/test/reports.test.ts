import { describe, expect, it } from 'vitest'
import { barPath, niceMax } from '@/features/dashboard/DashboardPage'
import { columnTotals, fmtCell } from '@/features/reports/ReportPage'
import { pivotByGodown, valuationBy } from '@/features/reports/StockReports'

const stock = [
  { item_id: 'i1', item_code: 'A', item_name: 'Alpha', category_id: 'c1', category_name: 'Accessories', uom: 'PCS', godown_id: 'g1', godown_code: 'MAIN', sub_location_code: 'R1', qty: 10, avg_cost: 100, value: 1000 },
  { item_id: 'i1', item_code: 'A', item_name: 'Alpha', category_id: 'c1', category_name: 'Accessories', uom: 'PCS', godown_id: 'g1', godown_code: 'MAIN', sub_location_code: null, qty: 5, avg_cost: 100, value: 500 },
  { item_id: 'i1', item_code: 'A', item_name: 'Alpha', category_id: 'c1', category_name: 'Accessories', uom: 'PCS', godown_id: 'g2', godown_code: 'BACK', sub_location_code: null, qty: 2, avg_cost: 100, value: 200 },
  { item_id: 'i2', item_code: 'B', item_name: 'Beta', category_id: null, category_name: null, uom: 'PCS', godown_id: 'g1', godown_code: 'MAIN', sub_location_code: null, qty: 0, avg_cost: 5, value: 0 },
  { item_id: 'i3', item_code: 'C', item_name: 'Gamma', category_id: null, category_name: null, uom: 'PCS', godown_id: 'g2', godown_code: 'BACK', sub_location_code: null, qty: 60, avg_cost: 5, value: 300 },
]

describe('stock pivots', () => {
  it('puts each item on one row with a column per godown', () => {
    const rows = pivotByGodown(stock)
    expect(rows.map((r) => [r.item_code, r.by.g1 ?? 0, r.by.g2 ?? 0, r.total])).toEqual([['A', 15, 2, 17], ['C', 0, 60, 60]])
    expect(rows[0].racks).toContain('MAIN/R1')
  })
  it('values stock by category with shares adding to 100', () => {
    const rows = valuationBy(stock, 'category')
    expect(rows.map((r) => [r.name, r.items, r.value])).toEqual([['Accessories', 1, 1700], ['No category', 2, 300]])
    expect(rows.reduce((s, r) => s + r.share, 0)).toBeCloseTo(100)
  })
  it('values stock by godown', () => {
    expect(valuationBy(stock, 'godown').map((r) => [r.name, r.value])).toEqual([['MAIN', 1500], ['BACK', 500]])
  })
})

describe('report table helpers', () => {
  it('sums only total columns', () => {
    const cols = [{ header: 'a', value: (r: { a: number }) => r.a, total: true }, { header: 'b', value: () => 'x' }]
    expect(columnTotals(cols, [{ a: 1.5 }, { a: 2 }])).toEqual([3.5, null])
  })
  it('formats cells', () => {
    expect(fmtCell(1234.5, 'money')).toBe('1,234.50')
    expect(fmtCell(12.345, 'pct')).toBe('12.35%')
    expect(fmtCell(null, 'money')).toBe('')
  })
})

describe('chart helpers', () => {
  it('rounds the axis up to 1, 2 or 5 times a power of ten', () => {
    expect([0, 0.7, 13, 180, 4200, 51000].map(niceMax)).toEqual([1, 1, 20, 200, 5000, 100000])
  })
  it('draws a bar anchored to the baseline with a rounded top', () => {
    expect(barPath(10, 50, 20, 100)).toBe('M10,100 V54 Q10,50 14,50 H26 Q30,50 30,54 V100 Z')
  })
})
