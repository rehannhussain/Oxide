import { useEffect, useRef, useState } from 'react'
export type { PickedItem } from './itemSearch'
import { searchItems, type PickedItem } from './itemSearch'
import { useAuth } from '@/features/auth/AuthProvider'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'

/**
 * Search by code, name, barcode, part number or alternate code. Enter picks the one exact
 * code/barcode/part-number match (so a barcode scanner works), or the highlighted result.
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
  const inputRef = useRef<HTMLInputElement>(null)
  // The list is drawn with fixed position so table and card overflow never clips it.
  const [box, setBox] = useState<{ left: number; top: number; width: number } | null>(null)
  useEffect(() => {
    if (!open) return
    const place = () => {
      const r = inputRef.current?.getBoundingClientRect()
      if (r) setBox({ left: r.left, top: r.bottom + 4, width: r.width })
    }
    place()
    window.addEventListener('scroll', place, true)
    window.addEventListener('resize', place)
    return () => { window.removeEventListener('scroll', place, true); window.removeEventListener('resize', place) }
  }, [open, results])

  useEffect(() => {
    if (!open || !shop) return
    const term = text.trim()
    const n = ++seq.current
    const t = setTimeout(async () => {
      const { items } = await searchItems(term)
      if (n === seq.current) {
        setResults(items)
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
      if (term) {
        // A scanner may be faster than the search: look the code up directly.
        const { items, exact } = await searchItems(term)
        if (exact.length === 1) return pick(exact[0])
        if (exact.length > 1) {
          // One part number, several items (e.g. genuine and aftermarket): let the user choose.
          seq.current++
          setResults(items)
          setActive(0)
          setOpen(true)
          return
        }
      }
      if (results[active]) pick(results[active])
    }
  }

  return (
    <div className="relative">
      <Input
        ref={inputRef}
        id={id}
        value={open ? text : value ? `${value.code} · ${value.name}` : text}
        placeholder="Code, name, part no or scan barcode"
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
        <ul role="listbox" style={box ? { position: 'fixed', left: box.left, top: box.top, width: Math.max(box.width, 288) } : undefined} className="absolute z-50 mt-1 max-h-64 w-full min-w-72 overflow-auto rounded-md border border-slate-200 bg-white py-1 text-sm shadow-lg">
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
              {(r.matched || r.part_no) && (
                <span className="block font-mono text-[11px] text-slate-500">{r.matched ?? `Part no ${r.part_no}`}</span>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
