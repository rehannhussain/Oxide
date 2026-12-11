import { supabase } from '@/lib/supabase'

export interface PickedItem {
  id: string
  code: string
  name: string
  uom_id: string
  uom_code: string
  purchase_price: number
  sale_price: number
  tax_pct: number
  barcode: string | null
  part_no: string | null
  /** Why it matched, when it was a part number or alternate code. */
  matched?: string | null
}

const SELECT = 'id, code, name, uom_id, purchase_price, sale_price, tax_pct, barcode, part_no, uoms!items_uom_id_shop_id_fkey(code)'
type Raw = Omit<PickedItem, 'uom_code'> & { uoms: { code: string } | null }
const toPicked = (r: Raw): PickedItem => ({ ...r, uom_code: r.uoms?.code ?? '' })
const KIND_LABEL: Record<string, string> = { part_no: 'Part no', oem: 'OEM', cross_ref: 'Alt', supplier: 'Supplier code', old: 'Old code' }

interface Hit { id: string; matched_code: string | null; matched_kind: string | null; exact: boolean }

/** Searches code, name, barcode, part number and alternate codes; exact code matches come first. */
export async function searchItems(term: string, limit = 12): Promise<{ items: PickedItem[]; exact: PickedItem[] }> {
  const { data: hits, error } = await supabase.rpc('search_items', { p_term: term, p_limit: limit })
  if (error || !hits?.length) return { items: [], exact: [] }
  const list = hits as Hit[]
  const { data } = await supabase.from('items').select(SELECT).in('id', list.map((h) => h.id))
  const byId = new Map(((data ?? []) as unknown as Raw[]).map((r) => [r.id, toPicked(r)]))
  const items = list.flatMap((h) => {
    const it = byId.get(h.id)
    if (!it) return []
    return [{ ...it, matched: h.matched_code ? `${KIND_LABEL[h.matched_kind ?? ''] ?? 'Code'} ${h.matched_code}` : null, _exact: h.exact }]
  })
  return {
    items: items.map(({ _exact, ...r }) => r), // eslint-disable-line @typescript-eslint/no-unused-vars
    exact: items.filter((r) => r._exact).map(({ _exact, ...r }) => r), // eslint-disable-line @typescript-eslint/no-unused-vars
  }
}

