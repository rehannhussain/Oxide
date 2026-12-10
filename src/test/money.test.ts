import { describe, expect, it } from 'vitest'
import { agingBucket, autoAllocate } from '@/features/money/allocate'

const docs = [
  { doc_id: 'b', doc_no: 'SI-2', doc_date: '2026-12-01', outstanding: 250 },
  { doc_id: 'a', doc_no: 'SI-1', doc_date: '2026-10-01', outstanding: 200 },
  { doc_id: 'c', doc_no: 'SI-3', doc_date: '2026-12-05', outstanding: 100.5 },
]

describe('autoAllocate', () => {
  it('fills the oldest documents first', () => {
    expect(autoAllocate(300, docs)).toEqual({ a: '200.00', b: '100.00' })
  })
  it('never allocates more than is open; the rest stays on account', () => {
    expect(autoAllocate(1000, docs)).toEqual({ a: '200.00', b: '250.00', c: '100.50' })
  })
  it('handles cents without drift', () => {
    expect(autoAllocate(450.1, docs)).toEqual({ a: '200.00', b: '250.00', c: '0.10' })
  })
  it('allocates nothing for zero', () => {
    expect(autoAllocate(0, docs)).toEqual({})
  })
})

describe('agingBucket', () => {
  it('puts ages in the right bucket', () => {
    expect([0, 30, 31, 60, 61, 90, 91, 400].map(agingBucket)).toEqual(['d0_30', 'd0_30', 'd31_60', 'd31_60', 'd61_90', 'd61_90', 'd90_plus', 'd90_plus'])
  })
})
