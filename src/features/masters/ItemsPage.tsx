import { useEffect, useState } from 'react'
import { useForm, type Resolver } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { toast } from 'sonner'
import { ImageOff, ImagePlus, Plus, X } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { unwrap } from '@/lib/api'
import { useAuth } from '@/features/auth/AuthProvider'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { NativeSelect } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { Button } from '@/components/ui/button'
import { formatAmount } from '@/lib/utils'
import { ActiveBadge, MasterListPage, saveRow, type MasterConfig } from './MasterListPage'
import { ImportDialog } from './ImportDialog'
import { ALT_KINDS, altCodesText, type AltCode, type AltKind } from './altCodes'
import { friendlyDbError } from './errors'
import { useCategories, useGodowns, useUoms } from './lookups'

export interface ItemRow {
  id: string
  code: string
  name: string
  category_id: string | null
  sub_category_id: string | null
  brand: string | null
  uom_id: string
  purchase_price: number
  sale_price: number
  tax_pct: number
  barcode: string | null
  part_no: string | null
  alt?: AltCode[]
  image_path: string | null
  is_active: boolean
  category: { name: string } | null
  sub_category: { name: string } | null
  uom: { code: string } | null
  [k: string]: unknown
}

const num = (label: string, max = 9_999_999_999_999) =>
  z.coerce.number({ error: `${label} must be a number` }).min(0, `${label} cannot be negative`).max(max)

const itemSchema = z.object({
  code: z.string().trim().min(1, 'Code is required'),
  name: z.string().trim().min(1, 'Name is required'),
  category_id: z.string(),
  sub_category_id: z.string(),
  brand: z.string(),
  uom_id: z.string().min(1, 'Unit is required'),
  purchase_price: num('Purchase price'),
  sale_price: num('Sale price'),
  tax_pct: num('Tax %', 100),
  barcode: z.string().trim().regex(/^[0-9A-Za-z-]*$/, 'Letters, numbers and - only'),
  part_no: z.string().trim().max(60, 'At most 60 characters'),
  is_active: z.boolean(),
})
type ItemForm = z.infer<typeof itemSchema>

interface ThresholdRow { godown_id: string; min_level: string; max_level: string; reorder_qty: string }

const MAX_IMAGE_BYTES = 2 * 1024 * 1024

function ItemFormView({ row, readOnly, onDone }: { row: ItemRow | null; readOnly: boolean; onDone: () => void }) {
  const { shop, settings } = useAuth()
  const { data: cats = [] } = useCategories()
  const { data: uoms = [] } = useUoms()
  const { data: godowns = [] } = useGodowns()
  const [thresholds, setThresholds] = useState<Record<string, ThresholdRow>>({})
  const [imageFile, setImageFile] = useState<File | null>(null)
  const [imageUrl, setImageUrl] = useState<string | null>(null)
  const [removeImage, setRemoveImage] = useState(false)
  const [thresholdError, setThresholdError] = useState<string | null>(null)
  const [alts, setAlts] = useState<AltCode[]>([])
  const [altError, setAltError] = useState<string | null>(null)

  const { register, handleSubmit, watch, setValue, formState } = useForm<ItemForm>({
    resolver: zodResolver(itemSchema) as unknown as Resolver<ItemForm>,
    defaultValues: {
      code: row?.code ?? '', name: row?.name ?? '', category_id: row?.category_id ?? '', sub_category_id: row?.sub_category_id ?? '',
      brand: row?.brand ?? '', uom_id: row?.uom_id ?? '', purchase_price: row?.purchase_price ?? 0, sale_price: row?.sale_price ?? 0,
      tax_pct: row?.tax_pct ?? Number(settings?.default_tax_pct ?? 0), barcode: row?.barcode ?? '', part_no: row?.part_no ?? '', is_active: row?.is_active ?? true,
    },
  })
  const categoryId = watch('category_id')
  const errors = formState.errors

  // Default the unit once lookups arrive; for an existing item, re-apply its unit and category
  // (a select rendered before its options arrive would otherwise show "Select").
  useEffect(() => {
    if (!row && uoms.length && !watch('uom_id')) setValue('uom_id', uoms[0].id)
    if (row && uoms.length) setValue('uom_id', row.uom_id)
  }, [uoms, row, setValue, watch])
  useEffect(() => {
    if (row && cats.length) {
      setValue('category_id', row.category_id ?? '')
      setValue('sub_category_id', row.sub_category_id ?? '')
    }
  }, [cats, row, setValue])

  // Load thresholds and the image of an existing item.
  useEffect(() => {
    if (!row) return
    supabase.from('item_thresholds').select('godown_id, min_level, max_level, reorder_qty').eq('item_id', row.id).then(({ data }) => {
      const map: Record<string, ThresholdRow> = {}
      for (const t of data ?? []) map[t.godown_id] = { godown_id: t.godown_id, min_level: String(t.min_level), max_level: String(t.max_level), reorder_qty: String(t.reorder_qty) }
      setThresholds(map)
    })
    supabase.from('item_alt_codes').select('code, kind, note').eq('item_id', row.id).order('kind').order('code').then(({ data }) => setAlts((data ?? []) as AltCode[]))
    if (row.image_path) {
      supabase.storage.from('shop-files').createSignedUrl(row.image_path, 3600).then(({ data }) => setImageUrl(data?.signedUrl ?? null))
    }
  }, [row])

  const pickImage = (f: File | undefined) => {
    if (!f) return
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(f.type)) return toast.error('Use a PNG, JPG or WebP image')
    if (f.size > MAX_IMAGE_BYTES) return toast.error('Image must be 2 MB or smaller')
    setImageFile(f)
    setRemoveImage(false)
    setImageUrl(URL.createObjectURL(f))
  }

  const setT = (godownId: string, key: keyof ThresholdRow, value: string) =>
    setThresholds((t) => ({ ...t, [godownId]: { ...(t[godownId] ?? { godown_id: godownId, min_level: '', max_level: '', reorder_qty: '' }), [key]: value } }))

  const onSubmit = async (v: ItemForm) => {
    // Validate thresholds before saving anything.
    for (const t of Object.values(thresholds)) {
      const min = Number(t.min_level || 0), max = Number(t.max_level || 0), rq = Number(t.reorder_qty || 0)
      if ([min, max, rq].some((n) => Number.isNaN(n) || n < 0)) return setThresholdError('Levels must be zero or more')
      if (max > 0 && max < min) {
        const g = godowns.find((x) => x.id === t.godown_id)
        return setThresholdError(`${g?.code ?? 'A godown'}: max level must be at least the min level`)
      }
    }
    setThresholdError(null)
    const cleanAlts = alts.map((a) => ({ ...a, code: a.code.trim(), note: a.note?.trim() || null })).filter((a) => a.code)
    const seen = new Set<string>()
    for (const a of cleanAlts) {
      if (a.code.length > 60) return setAltError(`"${a.code.slice(0, 20)}…" is longer than 60 characters`)
      if (seen.has(a.code.toLowerCase())) return setAltError(`${a.code} is listed twice`)
      seen.add(a.code.toLowerCase())
    }
    setAltError(null)

    const id = await saveRow('items', row?.id, {
      code: v.code, name: v.name, category_id: v.category_id || null, sub_category_id: v.sub_category_id || null,
      brand: v.brand || null, uom_id: v.uom_id, purchase_price: v.purchase_price, sale_price: v.sale_price,
      tax_pct: v.tax_pct, barcode: v.barcode || null, part_no: v.part_no || null, is_active: v.is_active,
    }, 'Item')
    if (!id) return

    // Thresholds: upsert the filled rows, delete the cleared ones.
    const filled = Object.values(thresholds).filter((t) => Number(t.min_level || 0) + Number(t.max_level || 0) + Number(t.reorder_qty || 0) > 0)
    const cleared = Object.values(thresholds).filter((t) => !filled.includes(t)).map((t) => t.godown_id)
    if (filled.length) {
      const { error } = await supabase.from('item_thresholds').upsert(
        filled.map((t) => ({ shop_id: shop!.id, item_id: id, godown_id: t.godown_id, min_level: Number(t.min_level || 0), max_level: Number(t.max_level || 0), reorder_qty: Number(t.reorder_qty || 0) })),
        { onConflict: 'item_id,godown_id' },
      )
      if (error) return void toast.error(friendlyDbError(error.message))
    }
    if (cleared.length) await supabase.from('item_thresholds').delete().eq('item_id', id).in('godown_id', cleared)

    // Alternate codes: replace the item's list with the one on the form.
    await supabase.from('item_alt_codes').delete().eq('item_id', id)
    if (cleanAlts.length) {
      const { error } = await supabase.from('item_alt_codes').insert(cleanAlts.map((a) => ({ shop_id: shop!.id, item_id: id, code: a.code, kind: a.kind, note: a.note })))
      if (error) return void toast.error(friendlyDbError(error.message))
    }

    // Image.
    if (imageFile) {
      const ext = imageFile.type.split('/')[1].replace('jpeg', 'jpg')
      const path = `${shop!.id}/items/${id}-${Date.now()}.${ext}`
      const up = await supabase.storage.from('shop-files').upload(path, imageFile, { contentType: imageFile.type })
      if (up.error) return void toast.error(`Item saved, but the image failed: ${up.error.message}`)
      if (row?.image_path) await supabase.storage.from('shop-files').remove([row.image_path])
      unwrap(await supabase.from('items').update({ image_path: path }).eq('id', id))
    } else if (removeImage && row?.image_path) {
      await supabase.storage.from('shop-files').remove([row.image_path])
      await supabase.from('items').update({ image_path: null }).eq('id', id)
    }
    onDone()
  }

  const topCats = cats.filter((c) => !c.parent_id && (c.is_active || c.id === row?.category_id))
  const subCats = cats.filter((c) => c.parent_id === categoryId && (c.is_active || c.id === row?.sub_category_id))
  const field = (name: keyof ItemForm, label: string, extra?: React.InputHTMLAttributes<HTMLInputElement>) => (
    <div className="space-y-1">
      <Label htmlFor={`i_${name}`}>{label}</Label>
      <Input id={`i_${name}`} {...extra} {...register(name)} />
      {errors[name] && <p className="text-xs text-danger">{errors[name]?.message as string}</p>}
    </div>
  )
  const money = { type: 'number', step: '0.01', inputMode: 'decimal' as const }

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="space-y-5" noValidate>
      <fieldset disabled={readOnly || formState.isSubmitting} className="space-y-5">
        <div className="grid gap-5 sm:grid-cols-[1fr_140px]">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {field('code', 'Item code')}
            {field('barcode', 'Barcode')}
            <div className="sm:col-span-2">{field('name', 'Item name')}</div>
            <div className="space-y-1">
              <Label htmlFor="i_category_id">Category</Label>
              <NativeSelect id="i_category_id" {...register('category_id', { onChange: () => setValue('sub_category_id', '') })}>
                <option value="">— None —</option>
                {topCats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </NativeSelect>
            </div>
            <div className="space-y-1">
              <Label htmlFor="i_sub_category_id">Sub-category</Label>
              <NativeSelect id="i_sub_category_id" disabled={!categoryId || !subCats.length} {...register('sub_category_id')}>
                <option value="">— None —</option>
                {subCats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </NativeSelect>
            </div>
            {field('brand', 'Brand')}
            {field('part_no', 'Part / model number', { placeholder: 'e.g. 04465-02220' })}
            <div className="space-y-1">
              <Label htmlFor="i_uom_id">Unit</Label>
              <NativeSelect id="i_uom_id" {...register('uom_id')}>
                <option value="">— Select —</option>
                {uoms.filter((u) => u.is_active || u.id === row?.uom_id).map((u) => <option key={u.id} value={u.id}>{u.code} – {u.name}</option>)}
              </NativeSelect>
              {errors.uom_id && <p className="text-xs text-danger">{errors.uom_id.message}</p>}
            </div>
          </div>
          <div className="space-y-2">
            <Label>Image</Label>
            <div className="relative flex h-32 w-full items-center justify-center overflow-hidden rounded-md border border-dashed border-slate-300 bg-slate-50">
              {imageUrl && !removeImage ? <img src={imageUrl} alt="Item" className="h-full w-full object-cover" /> : <ImageOff className="h-8 w-8 text-slate-300" />}
              {imageUrl && !removeImage && !readOnly && (
                <button type="button" onClick={() => { setRemoveImage(true); setImageFile(null) }} className="absolute right-1 top-1 rounded bg-white/90 p-1 shadow" aria-label="Remove image">
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>
            {!readOnly && (
              <label className="flex cursor-pointer items-center justify-center gap-1 rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs hover:bg-slate-50">
                <ImagePlus className="h-3.5 w-3.5" /> Choose image
                <input type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" onChange={(e) => pickImage(e.target.files?.[0])} />
              </label>
            )}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {field('purchase_price', `Purchase price (${settings?.currency ?? 'PKR'})`, money)}
          {field('sale_price', `Sale price (${settings?.currency ?? 'PKR'})`, money)}
          {field('tax_pct', 'Tax %', money)}
          <label className="flex items-center gap-3 pt-6 text-sm">
            <Switch checked={watch('is_active')} onCheckedChange={(c) => setValue('is_active', c)} aria-label="Active" /> Active
          </label>
        </div>

        <div>
          <h3 className="mb-2 text-sm font-semibold text-slate-700">Alternate codes</h3>
          {alts.length > 0 && (
            <ul className="mb-2 space-y-2" aria-label="Alternate codes">
              {alts.map((a, i) => (
                <li key={i} className="grid grid-cols-[1fr_150px_1fr_auto] items-center gap-2">
                  <Input aria-label={`Alternate code ${i + 1}`} value={a.code} placeholder="Code" className="h-8 font-mono"
                    onChange={(e) => setAlts((x) => x.map((y, j) => (j === i ? { ...y, code: e.target.value } : y)))} />
                  <NativeSelect aria-label={`Kind of code ${i + 1}`} value={a.kind} className="h-8"
                    onChange={(e) => setAlts((x) => x.map((y, j) => (j === i ? { ...y, kind: e.target.value as AltKind } : y)))}>
                    {ALT_KINDS.map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}
                  </NativeSelect>
                  <Input aria-label={`Note ${i + 1}`} value={a.note ?? ''} placeholder="Note (optional)" className="h-8"
                    onChange={(e) => setAlts((x) => x.map((y, j) => (j === i ? { ...y, note: e.target.value } : y)))} />
                  {!readOnly && (
                    <button type="button" aria-label={`Remove code ${i + 1}`} className="rounded p-1 text-slate-400 hover:text-danger"
                      onClick={() => setAlts((x) => x.filter((_, j) => j !== i))}>
                      <X className="h-4 w-4" />
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
          {!readOnly && (
            <Button type="button" variant="outline" size="sm" onClick={() => setAlts((x) => [...x, { code: '', kind: 'cross_ref', note: '' }])}>
              <Plus className="h-4 w-4" /> Add code
            </Button>
          )}
          {altError && <p className="mt-1 text-xs text-danger">{altError}</p>}
          <p className="mt-1 text-xs text-slate-500">OEM numbers, cross-reference numbers, supplier codes or old codes. Typing any of them in an item search finds this item.</p>
        </div>

        <div>
          <h3 className="mb-2 text-sm font-semibold text-slate-700">Stock levels per godown</h3>
          {godowns.length === 0 ? (
            <p className="text-sm text-slate-500">Add godowns first to set reorder levels.</p>
          ) : (
            <div className="overflow-x-auto rounded border border-slate-200">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 text-xs uppercase text-slate-500">
                  <tr><th className="px-3 py-2 text-left">Godown</th><th className="px-3 py-2">Min (reorder) level</th><th className="px-3 py-2">Max level</th><th className="px-3 py-2">Reorder qty</th></tr>
                </thead>
                <tbody>
                  {godowns.filter((g) => g.is_active || thresholds[g.id]).map((g) => (
                    <tr key={g.id} className="border-t border-slate-100">
                      <td className="px-3 py-1.5">{g.code} – {g.name}</td>
                      {(['min_level', 'max_level', 'reorder_qty'] as const).map((k) => (
                        <td key={k} className="px-2 py-1">
                          <Input
                            type="number" step="0.001" min="0" inputMode="decimal" className="h-8 text-right"
                            aria-label={`${g.code} ${k.replace('_', ' ')}`}
                            value={thresholds[g.id]?.[k] ?? ''}
                            onChange={(e) => setT(g.id, k, e.target.value)}
                          />
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {thresholdError && <p className="mt-1 text-xs text-danger">{thresholdError}</p>}
          <p className="mt-1 text-xs text-slate-500">Stock at or below the min level shows as low stock. Leave a row empty for no alert in that godown.</p>
        </div>
      </fieldset>
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" onClick={onDone}>{readOnly ? 'Close' : 'Cancel'}</Button>
        {!readOnly && <Button type="submit" disabled={formState.isSubmitting}>Save item</Button>}
      </div>
    </form>
  )
}

export function ItemsPage() {
  const currency = useAuth().settings?.currency ?? 'PKR'
  const { data: cats = [] } = useCategories()
  const [importing, setImporting] = useState(false)
  const config: MasterConfig<ItemRow> = {
    table: 'items', iface: 'items', title: 'Items', singular: 'Item', description: 'Materials and products this shop buys and sells',
    select: '*, category:categories!items_category_id_shop_id_fkey (name), sub_category:categories!items_sub_category_id_shop_id_fkey (name), uom:uoms!items_uom_id_shop_id_fkey (code), alt:item_alt_codes (code, kind)',
    defaultSort: 'name', searchColumns: ['code', 'name', 'barcode', 'brand', 'part_no'], searchPlaceholder: 'Search code, name, part no, barcode, brand',
    columns: [
      { header: 'Code', cell: (r) => <span className="font-mono whitespace-nowrap">{r.code}</span>, sortField: 'code' },
      { header: 'Name', cell: (r) => <span className="font-medium">{r.name}</span>, sortField: 'name' },
      { header: 'Part no', cell: (r) => (
        <span className="font-mono text-xs whitespace-nowrap">
          {r.part_no}
          {r.alt?.length ? <span className="ml-1 text-slate-400" title={altCodesText(r.alt)}>+{r.alt.length}</span> : null}
        </span>
      ), sortField: 'part_no', className: 'hidden md:table-cell' },
      { header: 'Category', cell: (r) => [r.category?.name, r.sub_category?.name].filter(Boolean).join(' › '), className: 'hidden md:table-cell' },
      { header: 'Unit', cell: (r) => r.uom?.code, className: 'hidden sm:table-cell' },
      { header: 'Purchase', cell: (r) => formatAmount(r.purchase_price, currency), sortField: 'purchase_price', className: 'hidden lg:table-cell text-right' },
      { header: 'Sale', cell: (r) => formatAmount(r.sale_price, currency), sortField: 'sale_price', className: 'text-right' },
      { header: 'Tax %', cell: (r) => Number(r.tax_pct).toFixed(2), className: 'hidden xl:table-cell text-right' },
      { header: 'Status', cell: (r) => <ActiveBadge active={r.is_active} /> },
    ],
    exportColumns: [
      { header: 'Code', value: (r) => r.code }, { header: 'Name', value: (r) => r.name },
      { header: 'Category', value: (r) => r.category?.name }, { header: 'Sub-category', value: (r) => r.sub_category?.name },
      { header: 'Brand', value: (r) => r.brand }, { header: 'Unit', value: (r) => r.uom?.code },
      { header: 'Purchase price', value: (r) => Number(r.purchase_price).toFixed(2) }, { header: 'Sale price', value: (r) => Number(r.sale_price).toFixed(2) },
      { header: 'Tax %', value: (r) => r.tax_pct }, { header: 'Barcode', value: (r) => r.barcode },
      { header: 'Part Number', value: (r) => r.part_no }, { header: 'Alternate Codes', value: (r) => altCodesText(r.alt) },
    ],
    filters: (v, set) => (
      <NativeSelect value={v.category ?? ''} onChange={(e) => set({ ...v, category: e.target.value })} className="w-44" aria-label="Filter by category">
        <option value="">All categories</option>
        {cats.filter((c) => !c.parent_id).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
      </NativeSelect>
    ),
    applyFilters: (q, v) => (v.category ? q.eq('category_id', v.category) : q),
    form: (p) => <ItemFormView {...p} />,
    dialogClassName: 'max-w-3xl',
    onImport: () => setImporting(true),
  }
  return (
    <>
      <MasterListPage config={config} />
      {importing && <ImportDialog kind="items" onClose={() => setImporting(false)} />}
    </>
  )
}
