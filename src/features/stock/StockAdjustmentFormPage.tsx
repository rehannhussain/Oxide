import { useEffect, useState } from 'react'
import { useNavigate, useParams, Link } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { ArrowLeft, Ban, CheckCircle2, Plus, Printer, Save, Trash2 } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { unwrap } from '@/lib/api'
import { useAuth } from '@/features/auth/AuthProvider'
import { PageHeader } from '@/components/layout/AppShell'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { NativeSelect } from '@/components/ui/select'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { formatAmount, formatDate, formatDateTime, formatQty } from '@/lib/utils'
import { ItemPicker, type PickedItem } from '@/features/docs/ItemPicker'
import { DocStatusBadge, type DocStatus } from '@/features/docs/DocStatusBadge'
import { PrintDoc } from '@/features/docs/PrintDoc'
import { friendlyDocError } from '@/features/docs/errors'
import { useMyGodowns, useSubLocations } from '@/features/purchase/lookups'
import { useStockAt } from '@/features/sales/lookups'
import { ADJ_KINDS } from './StockLists'
import { todayPk } from '@/lib/dates'

type Kind = 'count' | 'damage' | 'expiry' | 'opening' | 'other'
interface Line {
  key: string
  item: { id: string; code: string; name: string } | null
  uom_code: string
  sub_location_id: string
  counted_qty: string
  qty_change: string
  unit_cost: string
  system_qty?: number | null
  value?: number | null
}
interface Header { doc_date: string; godown_id: string; kind: Kind; reason: string; remarks: string }
interface Loaded { id: string; doc_no: string; status: DocStatus; created_by: string | null; posted_at: string | null; cancelled_at: string | null; total_value: number }

const today = todayPk
const blankLine = (): Line => ({ key: crypto.randomUUID(), item: null, uom_code: '', sub_location_id: '', counted_qty: '', qty_change: '', unit_cost: '' })
const num = (s: string) => (s === '' ? 0 : Number(s))
/** Damage and expiry only take stock out; opening only adds. */
const signFor = (k: Kind) => (k === 'damage' || k === 'expiry' ? -1 : k === 'opening' ? 1 : 0)

export function StockAdjustmentFormPage() {
  const { id: routeId } = useParams()
  const isNew = !routeId || routeId === 'new'
  const navigate = useNavigate()
  const qc = useQueryClient()
  const { shop, can, userId, settings } = useAuth()
  const currency = settings?.currency ?? 'PKR'

  const [header, setHeader] = useState<Header>({ doc_date: today(), godown_id: '', kind: 'count', reason: '', remarks: '' })
  const [lines, setLines] = useState<Line[]>([blankLine()])
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [busy, setBusy] = useState(false)
  const [confirm, setConfirm] = useState<'post' | 'cancel' | null>(null)
  const [dirty, setDirty] = useState(false)

  const godowns = useMyGodowns()
  const racks = useSubLocations(header.godown_id)
  const filled = lines.filter((l) => l.item)
  const stock = useStockAt(header.godown_id, filled.map((l) => l.item!.id))

  const doc = useQuery({
    queryKey: ['sa_doc', routeId],
    enabled: !isNew && Boolean(shop),
    queryFn: async () => {
      const h = unwrap(await supabase.from('stock_adjustment_header').select('*').eq('id', routeId!).maybeSingle())
      if (!h) return null
      const l = unwrap(await supabase.from('stock_adjustment_lines')
        .select('*, items!stock_adjustment_lines_item_id_shop_id_fkey(code, name, uoms!items_uom_id_shop_id_fkey(code))')
        .eq('adjustment_id', routeId!).order('line_no'))
      return { h, l }
    },
  })

  useEffect(() => {
    if (!doc.data) return
    const { h, l } = doc.data
    setLoaded({ id: h.id, doc_no: h.doc_no, status: h.status, created_by: h.created_by, posted_at: h.posted_at, cancelled_at: h.cancelled_at, total_value: Number(h.total_value) })
    setHeader({ doc_date: h.doc_date, godown_id: h.godown_id, kind: h.kind, reason: h.reason ?? '', remarks: h.remarks ?? '' })
    setLines([
      ...l.map((r: Record<string, any>) => ({ // eslint-disable-line @typescript-eslint/no-explicit-any
        key: r.id, item: { id: r.item_id, code: r.items?.code, name: r.items?.name }, uom_code: r.items?.uoms?.code ?? '',
        sub_location_id: r.sub_location_id ?? '', counted_qty: r.counted_qty == null ? '' : String(Number(r.counted_qty)),
        qty_change: Number(r.qty_change) ? String(Number(r.qty_change)) : '', unit_cost: r.unit_cost == null ? '' : String(Number(r.unit_cost)),
        system_qty: r.system_qty, value: r.value,
      })),
      ...(h.status === 'draft' ? [blankLine()] : []),
    ])
    setDirty(false)
  }, [doc.data])

  useEffect(() => {
    if (isNew && !header.godown_id && godowns.data?.length === 1) setHeader((h) => ({ ...h, godown_id: godowns.data![0].id }))
  }, [isNew, godowns.data, header.godown_id])

  const status: DocStatus = loaded?.status ?? 'draft'
  const editable = status === 'draft' && (isNew ? can('stock_adjustment', 'create') : can('stock_adjustment', 'edit') || (can('stock_adjustment', 'create') && loaded?.created_by === userId))
  const isCount = header.kind === 'count'
  const sysQty = (l: Line) => stock.data?.filter((s) => s.item_id === l.item?.id && (s.sub_location_id ?? '') === l.sub_location_id).reduce((a, s) => a + s.qty, 0) ?? 0
  /** Change shown on screen: from the posted line, or worked out from the count. */
  const change = (l: Line) => (status === 'posted' ? num(l.qty_change) : isCount ? (l.counted_qty === '' ? 0 : num(l.counted_qty) - sysQty(l)) : num(l.qty_change))
  const rackCode = (sid: string) => racks.data?.find((s) => s.id === sid)?.code ?? ''

  const setH = (patch: Partial<Header>) => { setHeader((h) => ({ ...h, ...patch })); setDirty(true) }
  const setLine = (key: string, patch: Partial<Line>) => { setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l))); setDirty(true) }
  const pickItem = (key: string, it: PickedItem) => {
    setLines((ls) => {
      const next = ls.map((l) => l.key === key ? { ...l, item: { id: it.id, code: it.code, name: it.name }, uom_code: it.uom_code } : l)
      return next[next.length - 1].item ? [...next, blankLine()] : next
    })
    setDirty(true)
    setTimeout(() => (document.getElementById(`qty-${key}`) as HTMLInputElement | null)?.focus(), 0)
  }

  const validate = (): string | null => {
    if (!header.godown_id) return 'Pick a godown.'
    if (!header.reason.trim()) return 'Enter a reason for the adjustment.'
    if (!filled.length) return 'Add at least one item.'
    const sign = signFor(header.kind)
    for (const [i, l] of filled.entries()) {
      if (isCount) {
        if (l.counted_qty === '' || num(l.counted_qty) < 0) return `Line ${i + 1}: enter the counted quantity (0 or more).`
      } else {
        const q = num(l.qty_change)
        if (!q) return `Line ${i + 1}: enter the quantity to add (+) or remove (−).`
        if (sign < 0 && q > 0) return `Line ${i + 1}: ${ADJ_KINDS[header.kind]} removes stock; enter a negative quantity.`
        if (sign > 0 && q < 0) return `Line ${i + 1}: opening stock adds stock; enter a positive quantity.`
      }
      if (l.unit_cost !== '' && num(l.unit_cost) < 0) return `Line ${i + 1}: cost cannot be negative.`
    }
    return null
  }

  const save = async (): Promise<string | null> => {
    const problem = validate()
    if (problem) { toast.error(problem); return null }
    const { data, error } = await supabase.rpc('save_stock_adjustment', {
      p_doc: { id: loaded?.id ?? null, doc_date: header.doc_date, godown_id: header.godown_id, kind: header.kind, reason: header.reason, remarks: header.remarks },
      p_lines: filled.map((l) => ({
        item_id: l.item!.id, sub_location_id: l.sub_location_id || null,
        counted_qty: isCount ? num(l.counted_qty) : null, qty_change: isCount ? 0 : num(l.qty_change),
        unit_cost: l.unit_cost === '' ? null : num(l.unit_cost),
      })),
    })
    if (error) { toast.error(friendlyDocError(error.message)); return null }
    return data as string
  }

  const refresh = (id: string) => {
    qc.invalidateQueries({ queryKey: ['stock_adjustment_header'] })
    qc.invalidateQueries({ queryKey: ['sa_doc', id] })
    qc.invalidateQueries({ queryKey: ['stock_at'] })
  }

  const onSave = async () => {
    setBusy(true)
    const id = await save()
    setBusy(false)
    if (!id) return
    toast.success('Draft saved')
    refresh(id)
    setDirty(false)
    if (isNew) navigate(`/txn/adjustments/${id}`, { replace: true })
  }

  const onPost = async () => {
    setConfirm(null)
    setBusy(true)
    const id = dirty || isNew ? await save() : loaded!.id
    if (!id) return setBusy(false)
    const { data, error } = await supabase.rpc('post_stock_adjustment', { p_id: id })
    setBusy(false)
    refresh(id)
    if (isNew) navigate(`/txn/adjustments/${id}`, { replace: true })
    if (error) return void toast.error(friendlyDocError(error.message))
    toast.success(`Adjustment ${data} approved and posted`)
    setDirty(false)
  }

  const onCancelDoc = async () => {
    setConfirm(null)
    setBusy(true)
    const { error } = await supabase.rpc('cancel_document', { p_doc_type: 'SA', p_id: loaded!.id })
    setBusy(false)
    if (error) return void toast.error(friendlyDocError(error.message))
    toast.success('Draft cancelled')
    refresh(loaded!.id)
  }

  if (!isNew && doc.isLoading) return <p className="text-slate-500">Loading…</p>
  if (!isNew && !doc.data) return <p className="text-slate-500">Adjustment not found, or you do not have access to its godown. <Link className="text-accent" to="/txn/adjustments">Back to adjustments</Link></p>

  const godown = godowns.all?.find((g) => g.id === header.godown_id)
  const showCost = header.kind === 'opening' || header.kind === 'count' || header.kind === 'other'

  return (
    <div>
      <div className="no-print">
        <PageHeader
          title={isNew ? 'New stock adjustment' : `Adjustment ${loaded?.doc_no ?? ''}`}
          description={isNew ? 'Record a count, damage, expiry or opening stock. Someone with the Post right approves it by posting.' : undefined}
          actions={
            <>
              <Button variant="outline" asChild><Link to="/txn/adjustments"><ArrowLeft className="h-4 w-4" /> Adjustments</Link></Button>
              {!isNew && can('stock_adjustment', 'print') && <Button variant="outline" onClick={() => window.print()}><Printer className="h-4 w-4" /> Print</Button>}
              {!isNew && status === 'draft' && can('stock_adjustment', 'delete') && (
                <Button variant="outline" disabled={busy} onClick={() => setConfirm('cancel')}><Ban className="h-4 w-4" /> Cancel draft</Button>
              )}
              {editable && <Button variant="outline" disabled={busy} onClick={onSave}><Save className="h-4 w-4" /> Save draft</Button>}
              {status === 'draft' && can('stock_adjustment', 'post') && (isNew ? editable : true) && (
                <Button disabled={busy} onClick={() => { const p = validate(); if (p) toast.error(p); else setConfirm('post') }}><CheckCircle2 className="h-4 w-4" /> Approve &amp; post</Button>
              )}
            </>
          }
        />

        {loaded && (
          <div className="mb-4 flex flex-wrap items-center gap-3 text-sm text-slate-600">
            <DocStatusBadge status={status} />
            {loaded.posted_at && <span>Approved {formatDateTime(loaded.posted_at)}</span>}
            {loaded.cancelled_at && <span>Cancelled {formatDateTime(loaded.cancelled_at)}</span>}
            {status === 'draft' && !can('stock_adjustment', 'post') && <span className="text-xs">Waiting for approval by a user with the Post right.</span>}
          </div>
        )}

        <Card>
          <CardContent className="grid gap-3 pt-5 sm:grid-cols-4">
            <div className="space-y-1">
              <Label htmlFor="doc_date">Date</Label>
              <Input id="doc_date" type="date" value={header.doc_date} disabled={!editable} onChange={(e) => setH({ doc_date: e.target.value })} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="godown">Godown</Label>
              <NativeSelect id="godown" value={header.godown_id} disabled={!editable} onChange={(e) => { setH({ godown_id: e.target.value }); setLines((ls) => ls.map((l) => ({ ...l, sub_location_id: '' }))) }}>
                <option value="">Select godown…</option>
                {godowns.data?.map((g) => <option key={g.id} value={g.id}>{g.code} · {g.name}</option>)}
              </NativeSelect>
            </div>
            <div className="space-y-1">
              <Label htmlFor="kind">Type</Label>
              <NativeSelect id="kind" value={header.kind} disabled={!editable} onChange={(e) => setH({ kind: e.target.value as Kind })}>
                {Object.entries(ADJ_KINDS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </NativeSelect>
            </div>
            <div className="space-y-1">
              <Label htmlFor="reason">Reason</Label>
              <Input id="reason" value={header.reason} disabled={!editable} placeholder="Required" onChange={(e) => setH({ reason: e.target.value })} />
            </div>
            <div className="space-y-1 sm:col-span-4">
              <Label htmlFor="remarks">Remarks</Label>
              <Input id="remarks" value={header.remarks} disabled={!editable} onChange={(e) => setH({ remarks: e.target.value })} />
            </div>
          </CardContent>
        </Card>

        <Card className="mt-4">
          <CardHeader className="pb-2">
            <CardTitle>Items</CardTitle>
            {editable && <p className="text-xs text-slate-500">{isCount ? 'Enter what you counted; the difference from system stock is worked out when posted.' : 'Enter + to add stock or − to remove it. Blank cost uses the current average.'}</p>}
          </CardHeader>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[52rem] text-sm">
              <thead className="border-y border-slate-200 bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="w-8 px-2 py-2">#</th>
                  <th className="min-w-64 px-2 py-2">Item</th>
                  <th className="w-32 px-2 py-2">Rack/shelf</th>
                  <th className="w-24 px-2 py-2 text-right">System qty</th>
                  {isCount && <th className="w-24 px-2 py-2 text-right">Counted</th>}
                  <th className="w-24 px-2 py-2 text-right">{isCount ? 'Difference' : 'Qty +/−'}</th>
                  <th className="w-14 px-2 py-2">Unit</th>
                  {showCost && <th className="w-28 px-2 py-2 text-right">Unit cost</th>}
                  {status === 'posted' && <th className="w-28 px-2 py-2 text-right">Value</th>}
                  {editable && <th className="w-10" />}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {lines.map((l, i) => {
                  const diff = change(l)
                  const sys = status === 'posted' ? Number(l.system_qty ?? 0) : sysQty(l)
                  return (
                    <tr key={l.key} data-testid="sa-line">
                      <td className="px-2 py-1.5 text-slate-400">{i + 1}</td>
                      <td className="px-2 py-1.5">
                        {editable ? <ItemPicker value={l.item} onPick={(it) => pickItem(l.key, it)} /> : <span><span className="font-mono text-xs text-slate-500">{l.item?.code}</span> {l.item?.name}</span>}
                      </td>
                      <td className="px-2 py-1.5">
                        {editable ? (
                          <NativeSelect value={l.sub_location_id} aria-label="Rack/shelf" disabled={!header.godown_id} onChange={(e) => setLine(l.key, { sub_location_id: e.target.value })}>
                            <option value="">—</option>
                            {racks.data?.map((s) => <option key={s.id} value={s.id}>{s.code}</option>)}
                          </NativeSelect>
                        ) : rackCode(l.sub_location_id) || '—'}
                      </td>
                      <td className="px-2 py-1.5 text-right tabular-nums text-slate-500">{l.item && (status !== 'cancelled') ? formatQty(sys) : ''}</td>
                      {isCount && (
                        <td className="px-2 py-1.5 text-right">
                          {editable ? <Input id={`qty-${l.key}`} aria-label="Counted quantity" inputMode="decimal" className="text-right" value={l.counted_qty} onChange={(e) => setLine(l.key, { counted_qty: e.target.value })} /> : formatQty(num(l.counted_qty))}
                        </td>
                      )}
                      <td className="px-2 py-1.5 text-right">
                        {editable && !isCount
                          ? <Input id={`qty-${l.key}`} aria-label="Quantity change" inputMode="decimal" className="text-right" value={l.qty_change} onChange={(e) => setLine(l.key, { qty_change: e.target.value })} />
                          : l.item && <span className={`tabular-nums font-medium ${diff < 0 ? 'text-danger' : diff > 0 ? 'text-green-700' : 'text-slate-500'}`} data-testid="sa-diff">{diff > 0 ? '+' : ''}{formatQty(diff)}</span>}
                      </td>
                      <td className="px-2 py-1.5 text-slate-500">{l.uom_code}</td>
                      {showCost && (
                        <td className="px-2 py-1.5 text-right">
                          {editable ? <Input aria-label="Unit cost" inputMode="decimal" className="text-right" placeholder="avg" value={l.unit_cost} onChange={(e) => setLine(l.key, { unit_cost: e.target.value })} /> : l.unit_cost ? Number(l.unit_cost).toFixed(4) : ''}
                        </td>
                      )}
                      {status === 'posted' && <td className={`px-2 py-1.5 text-right tabular-nums ${Number(l.value) < 0 ? 'text-danger' : ''}`}>{l.value != null ? Number(l.value).toFixed(2) : ''}</td>}
                      {editable && (
                        <td className="px-1">
                          {l.item && <Button size="sm" variant="ghost" aria-label="Remove line" onClick={() => { setLines((ls) => ls.filter((x) => x.key !== l.key)); setDirty(true) }}><Trash2 className="h-4 w-4 text-danger" /></Button>}
                        </td>
                      )}
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          {editable && !lines.some((l) => !l.item) && (
            <div className="p-3"><Button variant="outline" size="sm" onClick={() => setLines((ls) => [...ls, blankLine()])}><Plus className="h-4 w-4" /> Add line</Button></div>
          )}
          {status === 'posted' && (
            <div className="flex justify-end border-t border-slate-100 p-4 text-sm">
              <span className="text-slate-500">Net value&nbsp;</span>
              <span className={`font-semibold tabular-nums ${loaded!.total_value < 0 ? 'text-danger' : ''}`} data-testid="sa-total">{formatAmount(loaded!.total_value, currency)}</span>
            </div>
          )}
        </Card>
      </div>

      <PrintDoc
        title="Stock Adjustment"
        docNo={loaded?.doc_no ?? null}
        status={status}
        fields={[['Date', formatDate(header.doc_date)], ['Godown', godown ? `${godown.code} · ${godown.name}` : ''], ['Type', ADJ_KINDS[header.kind]], ['Reason', header.reason]]}
        columns={[{ header: '#' }, { header: 'Item' }, { header: 'Rack' }, { header: 'System', align: 'right' }, ...(isCount ? [{ header: 'Counted', align: 'right' as const }] : []), { header: 'Change', align: 'right' }, { header: 'Value', align: 'right' }]}
        rows={filled.map((l, i) => [
          i + 1, `${l.item!.code} ${l.item!.name}`, rackCode(l.sub_location_id), status === 'posted' ? formatQty(Number(l.system_qty ?? 0)) : '',
          ...(isCount ? [formatQty(num(l.counted_qty))] : []), formatQty(change(l)), l.value != null ? Number(l.value).toFixed(2) : '',
        ])}
        totals={status === 'posted' ? [['Net value', formatAmount(loaded!.total_value, currency)]] : []}
        notes={header.remarks}
        signatures={['Counted by', 'Checked by', 'Approved by']}
      />

      {confirm && (
        <Dialog open onOpenChange={(o) => !o && setConfirm(null)}>
          <DialogContent className="max-w-sm">
            <DialogTitle>{confirm === 'post' ? 'Approve and post?' : 'Cancel this draft?'}</DialogTitle>
            <p className="text-sm text-slate-600">
              {confirm === 'post'
                ? `Stock in ${godown?.name ?? 'the godown'} is changed by the quantities shown${isCount ? ' (worked out against stock at the moment of posting)' : ''}. A posted adjustment cannot be edited.`
                : 'The draft keeps its number but is marked cancelled and can no longer be edited or posted.'}
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <Button variant="outline" onClick={() => setConfirm(null)}>Back</Button>
              {confirm === 'post' ? <Button onClick={onPost}>Approve &amp; post</Button> : <Button variant="destructive" onClick={onCancelDoc}>Cancel draft</Button>}
            </div>
          </DialogContent>
        </Dialog>
      )}
    </div>
  )
}
