import { ALL_NAV_ITEMS } from '@/lib/nav'

/** Filters a screen understands from the URL. Anything else is dropped. */
const FILTER_KEYS = ['from', 'to', 'q', 'party', 'status'] as const
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

/** Path for an assistant open_screen action, or null if the screen is unknown or not allowed. */
export function screenPath(screen: string, filters: Record<string, string> | undefined, allowed: readonly string[]): string | null {
  if (!allowed.includes(screen)) return null
  const item = ALL_NAV_ITEMS.find((i) => i.iface === screen)
  if (!item) return null
  const qs = new URLSearchParams()
  for (const k of FILTER_KEYS) {
    const v = filters?.[k]
    if (typeof v !== 'string' || !v.trim()) continue
    if ((k === 'from' || k === 'to') && !DATE_RE.test(v)) continue
    qs.set(k, v.trim().slice(0, 100))
  }
  // Free text the user named (e.g. an item) becomes the search box.
  for (const k of ['item', 'customer', 'supplier', 'search']) {
    const v = filters?.[k]
    if (!qs.has('q') && typeof v === 'string' && v.trim()) qs.set('q', v.trim().slice(0, 100))
  }
  const s = qs.toString()
  return s ? `${item.path}?${s}` : item.path
}

const DOC_PATHS: Record<string, string> = { GRN: '/txn/grn', SI: '/txn/sales-invoices', ST: '/txn/transfers' }

export function draftPath(docType: string, id: string): string {
  return `${DOC_PATHS[docType] ?? '/dashboard'}/${id}`
}

export const DOC_LABELS: Record<string, string> = { GRN: 'Draft GRN', SI: 'Draft sales invoice', ST: 'Draft stock transfer' }
