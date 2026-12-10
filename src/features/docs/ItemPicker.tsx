import { useEffect, useRef, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/features/auth/AuthProvider'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'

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
}

const SELECT = 'id, code, name, uom_id, purchase_price, sale_price, tax_pct, barcode, uoms!items_uom_id_shop_id_fkey(code)'
type Raw = Omit<PickedItem, 'uom_code'> & { uoms: { code: string } | null }
const toPicked = (r: Raw): PickedItem => ({ ...r, uom_code: r.uoms?.code ?? '' })

/**
 * Search by code, name or barcode. Enter picks an exact code/barcode match
 * (so a barcode scanner works) or the first result.
 */
export function ItemPicker({ value, onPick, disabled, autoFocus, id }: {
  value: { code: string; name: string } | null
  onPick: (item: PickedItem) => void
  disabled?: boolean
  autoFocus?: boolean
  id?: string
}) {
  const { shop } = useAuth()
  const [text, setText] = useState('')
  const [open, setOpen] = useState(false)
  const [results, setResults] = useState<PickedItem[]>([])
  const [active, setActive] = useState(0)
  const seq = useRef(0)

  useEffect(() => {
    if (!open || !shop) return
    const term = text.trim().replace(/[%,()]/g, ' ')
    const n = ++seq.current
    const t = setTimeout(async () => {
      let q = supabase.from('items').select(SELECT).eq('shop_id', shop.id).eq('is_active', true).order('code').limit(12)
      if (term) q = q.or(`code.ilike.%${term}%,name.ilike.%${term}%,barcode.eq.${term}`)
      const { data } = await q
      if (n === seq.current) {
        setResults(((data ?? []) as unknown as Raw[]).map(toPicked))
        setActive(0)
      }
    }, 200)
    return () => clearTimeout(t)
  }, [text, open, shop])

  const pick = (item: PickedItem) => {
    onPick(item)
    setText('')
    setOpen(false)
  }

  const onKeyDown = async (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(a + 1, results.length - 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)) }
    else if (e.key === 'Escape') setOpen(false)
    else if (e.key === 'Enter') {
      e.preventDefault()
      const term = text.trim()
      if (!term && !results.length) return
      const exact = results.find((r) => r.barcode === term || r.code.toLowerCase() === term.toLowerCase())
      if (exact) return pick(exact)
      if (term) {
        // A scanner may be faster than the search: look the barcode up directly.
        const { data } = await supabase.from('items').select(SELECT).eq('shop_id', shop!.id).eq('is_active', true)
          .or(`barcode.eq.${term},code.ilike.${term.replace(/[%,()]/g, '')}`).limit(1)
        if (data?.[0]) return pick(toPicked(data[0] as unknown as Raw))
      }
      if (results[active]) pick(results[active])
    }
  }

  return (
    <div className="relative">
      <Input
        id={id}
        value={open ? text : value ? `${value.code} · ${value.name}` : text}
        placeholder="Code, name or scan barcode"
        disabled={disabled}
        autoFocus={autoFocus}
        aria-label="Item"
        autoComplete="off"
        onFocus={() => { setOpen(true); setText('') }}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onChange={(e) => { setText(e.target.value); setOpen(true) }}
        onKeyDown={onKeyDown}
      />
      {open && results.length > 0 && (
        <ul role="listbox" className="absolute z-30 mt-1 max-h-64 w-full min-w-72 overflow-auto rounded-md border border-slate-200 bg-white py-1 text-sm shadow-lg">
          {results.map((r, i) => (
            <li
              key={r.id}
              role="option"
              aria-selected={i === active}
              className={cn('cursor-pointer px-3 py-1.5', i === active && 'bg-slate-100')}
              onMouseDown={(e) => { e.preventDefault(); pick(r) }}
              onMouseEnter={() => setActive(i)}
            >
              <span className="whitespace-nowrap font-mono text-xs text-slate-500">{r.code}</span> {r.name}
              <span className="ml-1 text-xs text-slate-400">{r.uom_code}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
