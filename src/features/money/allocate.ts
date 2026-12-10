import { round2 } from '@/features/docs/lineMath'

/** Spread an amount over open documents, oldest first. Returns doc_id → amount as text; untouched docs are left out. */
export function autoAllocate(amount: number, docs: { doc_id: string; doc_date: string; doc_no: string; outstanding: number }[]): Record<string, string> {
  const out: Record<string, string> = {}
  let left = round2(amount)
  const sorted = [...docs].sort((a, b) => a.doc_date.localeCompare(b.doc_date) || a.doc_no.localeCompare(b.doc_no))
  for (const d of sorted) {
    if (left <= 0) break
    const take = round2(Math.min(left, d.outstanding))
    if (take > 0) {
      out[d.doc_id] = take.toFixed(2)
      left = round2(left - take)
    }
  }
  return out
}

/** Aging bucket for a document age in days. */
export function agingBucket(days: number): 'd0_30' | 'd31_60' | 'd61_90' | 'd90_plus' {
  if (days <= 30) return 'd0_30'
  if (days <= 60) return 'd31_60'
  if (days <= 90) return 'd61_90'
  return 'd90_plus'
}
