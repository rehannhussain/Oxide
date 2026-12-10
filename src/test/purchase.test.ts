import { describe, expect, it } from 'vitest'
import { docTotals, lineAmounts, round2 } from '@/features/docs/lineMath'
import { groupByGodown, stockStatus, type StockRow } from '@/features/reports/CurrentStockPage'

describe('document line maths (same as the database)', () => {
  it('computes gross, discount, tax on the discounted value, and amount', () => {
    expect(lineAmounts({ qty: 10, unit_price: 100, discount_pct: 10, tax_pct: 17 })).toEqual({ gross: 1000, discount: 100, tax: 153, amount: 1053 })
  })
  it('rounds half away from zero like Postgres', () => {
    expect(round2(0.125)).toBe(0.13)
    expect(round2(1.005)).toBe(1.01)
    expect(lineAmounts({ qty: 3, unit_price: 3.335, discount_pct: 0, tax_pct: 0 }).gross).toBe(10.01)
  })
  it('totals include freight in the net', () => {
    const t = docTotals([
      { qty: 10, unit_price: 100, discount_pct: 10, tax_pct: 17 },
      { qty: 5, unit_price: 50, discount_pct: 0, tax_pct: 0 },
    ], 135)
    expect(t).toMatchObject({ gross: 1250, discount: 100, tax: 153, freight: 135, net: 1438, qty: 15 })
  })
  it('treats blank inputs as zero', () => {
    expect(lineAmounts({ qty: NaN, unit_price: 5, discount_pct: 0, tax_pct: 0 }).amount).toBe(0)
  })
})

describe('current stock', () => {
  it('status against reorder levels', () => {
    expect(stockStatus(0, 5, 0)).toBe('out')
    expect(stockStatus(-1, null, null)).toBe('out')
    expect(stockStatus(3, 5, 0)).toBe('low')
    expect(stockStatus(5, 5, 0)).toBe('ok')
    expect(stockStatus(12, 5, 10)).toBe('over')
    expect(stockStatus(12, null, null)).toBe('ok')
  })
  it('adds rack rows into one row per item and godown', () => {
    const base = { item_code: 'A', item_name: 'A', brand: null, category_id: null, category_name: null, uom: 'PCS', godown_code: 'G1', godown_name: 'G1', avg_cost: 2, min_level: null, max_level: null, reorder_qty: null }
    const rows: StockRow[] = [
      { ...base, item_id: 'i1', godown_id: 'g1', sub_location_id: 'r1', sub_location_code: 'R1', qty: 4, value: 8 },
      { ...base, item_id: 'i1', godown_id: 'g1', sub_location_id: null, sub_location_code: null, qty: 1, value: 2 },
      { ...base, item_id: 'i1', godown_id: 'g2', sub_location_id: null, sub_location_code: null, qty: 7, value: 14 },
    ]
    const g = groupByGodown(rows)
    expect(g).toHaveLength(2)
    expect(g.find((r) => r.godown_id === 'g1')).toMatchObject({ qty: 5, value: 10, sub_location_code: null })
    expect(rows[0].qty).toBe(4) // input untouched
  })
})
