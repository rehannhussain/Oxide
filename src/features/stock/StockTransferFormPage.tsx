import { useEffect, useState } from 'react'
import { useNavigate, useParams, Link } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { ArrowLeft, Ban, CheckCircle2, PackageCheck, Plus, Printer, Save, Trash2, Truck } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { unwrap } from '@/lib/api'
import { useAuth } from '@/features/auth/AuthProvider'
import { PageHeader } from '@/components/layout/AppShell'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { NativeSelect } from '@/components/ui/select'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { formatAmount, formatDate, formatDateTime, formatQty } from '@/lib/utils'
import { ItemPicker, type PickedItem } from '@/features/docs/ItemPicker'
import { type DocStatus } from '@/features/docs/DocStatusBadge'
import { PrintDoc } from '@/features/docs/PrintDoc'
import { friendlyDocError } from '@/features/docs/errors'
import { useMyGodowns, useSubLocations } from '@/features/purchase/lookups'
import { useStockAt } from '@/features/sales/lookups'
import { TransferStatus } from './StockLists'
import { todayPk } from '@/lib/dates'

interface Line {
  key: string
  item: { id: string; code: string; name: string } | null
  uom_code: string
  from_sub_location_id: string
  to_sub_location_id: string
  qty: string
  unit_cost?: number | null
}
interface Header { doc_date: string; from_godown_id: string; to_godown_id: string; two_step: boolean; remarks: string }
interface Loaded {
  id: string; doc_no: string; status: DocStatus; created_by: string | null; posted_at: string | null
  received_at: string | null; cancelled_at: string | null; total_value: number; created_by_voice: boolean
}

const today = todayPk
const blankLine = (): Line => ({ key: crypto.randomUUID(), item: null, uom_code: '', from_sub_location_id: '', to_sub_location_id: '', qty: '' })
const num = (s: string) => (s === '' ? 0 : Number(s))

export function StockTransferFormPage() {
  const { id: routeId } = useParams()
  const isNew = !routeId || routeId === 'new'
  const navigate = useNavigate()
  const qc = useQueryClient()
  const { shop, can, userId, settings } = useAuth()
  const currency = settings?.currency ?? 'PKR'

  const [header, setHeader] = useState<Header>({ doc_date: today(), from_godown_id: '', to_godown_id: '', two_step: false, remarks: '' })
  const [lines, setLines] = useState<Line[]>([blankLine()])
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [busy, setBusy] = useState(false)
  const [confirm, setConfirm] = useState<'post' | 'cancel' | 'receive' | null>(null)
  const [dirty, setDirty] = useState(false)

  const godowns = useMyGodowns()
  const fromRacks = useSubLocations(header.from_godown_id)
  const toRacks = useSubLocations(header.to_godown_id)
  const filled = lines.filter((l) => l.item)
  const stock = useStockAt(header.from_godown_id, filled.map((l) => l.item!.id))

  const doc = useQuery({
    queryKey: ['st_doc', routeId],
    enabled: !isNew && Boolean(shop),
    queryFn: async () => {
      const h = unwrap(await supabase.from('stock_transfer_header').select('*').eq('id', routeId!).maybeSingle())
      if (!h) return null
      const l = unwrap(await supabase.from('stock_transfer_lines')
        .select('*, items!stock_transfer_lines_item_id_shop_id_fkey(code, name), uoms!stock_transfer_lines_uom_id_shop_id_fkey(code)')
        .eq('transfer_id', routeId!).order('line_no'))
      return { h, l }
    },
  })

  useEffect(() => {
    if (!doc.data) return
    const { h, l } = doc.data
    setLoaded({ id: h.id, doc_no: h.doc_no, status: h.status, created_by: h.created_by, posted_at: h.posted_at, received_at: h.received_at, cancelled_at: h.cancelled_at, total_value: Number(h.total_value), created_by_voice: h.created_by_voice })
    setHeader({ doc_date: h.doc_date, from_godown_id: h.from_godown_id, to_godown_id: h.to_godown_id, two_step: h.two_step, remarks: h.remarks ?? '' })
    setLines([
      ...l.map((r: Record<string, any>) => ({ // eslint-disable-line @typescript-eslint/no-explicit-any
        key: r.id, item: { id: r.item_id, code: r.items?.code, name: r.items?.name }, uom_code: r.uoms?.code ?? '',
        from_sub_location_id: r.from_sub_location_id ?? '', to_sub_location_id: r.to_sub_location_id ?? '', qty: String(Number(r.qty)), unit_cost: r.unit_cost,
      })),
      ...(h.status === 'draft' ? [blankLine()] : []),
    ])
    setDirty(false)
  }, [doc.data])

  const status: DocStatus = loaded?.status ?? 'draft'
  const inTransit = status === 'posted' && !loaded?.received_at
  const editable = status === 'draft' && (isNew ? can('stock_transfer', 'create') : can('stock_transfer', 'edit') || (can('stock_transfer', 'create') && loaded?.created_by === userId))
  const totalQty = filled.reduce((s, l) => s + num(l.qty), 0)
  const available = (l: Line) => stock.data?.filter((s) => s.item_id === l.item?.id && (s.sub_location_id ?? '') === l.from_sub_location_id).reduce((a, s) => a + s.qty, 0) ?? 0
  const racksAll = (godownId: string, rows: typeof fromRacks.data) => (sid: string) => (godownId && rows?.find((s) => s.id === sid)?.code) || ''
  const fromRack = racksAll(header.from_godown_id, fromRacks.data)
  const toRack = racksAll(header.to_godown_id, toRacks.data)

  const setH = (patch: Partial<Header>) => { setHeader((h) => ({ ...h, ...patch })); setDirty(true) }
  const setLine = (key: string, patch: Partial<Line>) => { setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l))); setDirty(true) }
  const pickItem = (key: string, it: PickedItem) => {
    setLines((ls) => {
      const next = ls.map((l) => l.key === key ? { ...l, item: { id: it.id, code: it.code, name: it.name }, uom_code: it.uom_code, qty: l.qty || '1' } : l)
      return next[next.length - 1].item ? [...next, blankLine()] : next
    })
    setDirty(true)
    setTimeout(() => (document.getElementById(`qty-${key}`) as HTMLInputElement | null)?.select(), 0)
  }

  const validate = (): string | null => {
    if (!header.from_godown_id) return 'Pick the godown to send from.'
    if (!header.to_godown_id) return 'Pick the godown to send to.'
    if (!filled.length) return 'Add at least one item.'
    for (const [i, l] of filled.entries()) {
      if (!(num(l.qty) > 0)) return `Line ${i + 1}: quantity must be above zero.`
      if (header.from_godown_id === header.to_godown_id && l.from_sub_location_id === l.to_sub_location_id)
        return `Line ${i + 1}: source and destination are the same place. Pick a different rack.`
    }
    return null
  }

  const save = async (): Promise<string | null> => {
    const problem = validate()
    if (problem) { toast.error(problem); return null }
    const { data, error } = await supabase.rpc('save_stock_transfer', {
      p_doc: { id: loaded?.id ?? null, doc_date: header.doc_date, from_godown_id: header.from_godown_id, to_godown_id: header.to_godown_id, two_step: header.two_step, remarks: header.remarks },
      p_lines: filled.map((l) => ({ item_id: l.item!.id, from_sub_location_id: l.from_sub_location_id || null, to_sub_location_id: l.to_sub_location_id || null, qty: num(l.qty) })),
    })
    if (error) { toast.error(friendlyDocError(error.message)); return null }
    return data as string
  }

  const refresh = (id: string) => {
    qc.invalidateQueries({ queryKey: ['stock_transfer_header'] })
    qc.invalidateQueries({ queryKey: ['st_doc', id] })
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
    if (isNew) navigate(`/txn/transfers/${id}`, { replace: true })
  }

  const onPost = async () => {
    setConfirm(null)
    setBusy(true)
    const id = dirty || isNew ? await save() : loaded!.id
    if (!id) return setBusy(false)
    const { data, error } = await supabase.rpc('post_stock_transfer', { p_id: id })
    setBusy(false)
    refresh(id)
    if (isNew) navigate(`/txn/transfers/${id}`, { replace: true })
    if (error) return void toast.error(friendlyDocError(error.message))
    toast.success(header.two_step ? `Transfer ${data} dispatched` : `Transfer ${data} posted`)
    setDirty(false)
  }

  const onReceive = async () => {
    setConfirm(null)
    setBusy(true)
    const { data, error } = await supabase.rpc('receive_stock_transfer', { p_id: loaded!.id })
    setBusy(false)
    refresh(loaded!.id)
    if (error) return void toast.error(friendlyDocError(error.message))
    toast.success(`Transfer ${data} received`)
  }

  const onCancelDoc = async () => {
    setConfirm(null)
    setBusy(true)
    const { error } = await supabase.rpc('cancel_document', { p_doc_type: 'ST', p_id: loaded!.id })
    setBusy(false)
    if (error) return void toast.error(friendlyDocError(error.message))
    toast.success('Draft cancelled')
    refresh(loaded!.id)
  }

  if (!isNew && doc.isLoading) return <p className="text-slate-500">Loading…</p>
  if (!isNew && !doc.data) return <p className="text-slate-500">Transfer not found, or you do not have access to its godowns. <Link className="text-accent" to="/txn/transfers">Back to transfers</Link></p>

  const gName = (id: string) => { const g = godowns.all?.find((x) => x.id === id); return g ? `${g.code} · ${g.name}` : '' }
  // Any active godown can receive; the sending godown must be one the user may use.
  const toChoices = godowns.all?.filter((g) => g.is_active || g.id === header.to_godown_id)

  return (
    <div>
      <div className="no-print">
        <PageHeader
          title={isNew ? 'New stock transfer' : `Transfer ${loaded?.doc_no ?? ''}`}
          description={isNew ? 'Move stock between godowns or racks. Save as draft, then Post.' : undefined}
          actions={
            <>
              <Button variant="outline" asChild><Link to="/txn/transfers"><ArrowLeft className="h-4 w-4" /> Transfers</Link></Button>
              {!isNew && can('stock_transfer', 'print') && <Button variant="outline" onClick={() => window.print()}><Printer className="h-4 w-4" /> Print</Button>}
              {!isNew && status === 'draft' && can('stock_transfer', 'delete') && (
                <Button variant="outline" disabled={busy} onClick={() => setConfirm('cancel')}><Ban className="h-4 w-4" /> Cancel draft</Button>
              )}
              {editable && <Button variant="outline" disabled={busy} onClick={onSave}><Save className="h-4 w-4" /> Save draft</Button>}
              {editable && can('stock_transfer', 'post') && (
                <Button disabled={busy} onClick={() => { const p = validate(); if (p) toast.error(p); else setConfirm('post') }}>
                  {header.two_step ? <><Truck className="h-4 w-4" /> Dispatch</> : <><CheckCircle2 className="h-4 w-4" /> Post</>}
                </Button>
              )}
              {inTransit && can('stock_transfer', 'post') && (
                <Button disabled={busy} onClick={() => setConfirm('receive')}><PackageCheck className="h-4 w-4" /> Receive</Button>
              )}
            </>
          }
        />

        {loaded && (
          <div className="mb-4 flex flex-wrap items-center gap-3 text-sm text-slate-600">
            <TransferStatus status={status} receivedAt={loaded.received_at} />
            {loaded.posted_at && <span>{header.two_step ? 'Dispatched' : 'Posted'} {formatDateTime(loaded.posted_at)}</span>}
            {loaded.received_at && header.two_step && <span>Received {formatDateTime(loaded.received_at)}</span>}
            {loaded.cancelled_at && <span>Cancelled {formatDateTime(loaded.cancelled_at)}</span>}
            {status === 'posted' && <span>Value {formatAmount(loaded.total_value, currency)}</span>}
            {loaded.created_by_voice && <span className="text-xs">Created by voice</span>}
          </div>
        )}

        <Card>
          <CardContent className="grid gap-3 pt-5 sm:grid-cols-4">
            <div className="space-y-1">
              <Label htmlFor="doc_date">Date</Label>
              <Input id="doc_date" type="date" value={header.doc_date} disabled={!editable} onChange={(e) => setH({ doc_date: e.target.value })} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="from_godown">From godown</Label>
              <NativeSelect id="from_godown" value={header.from_godown_id} disabled={!editable} onChange={(e) => { setH({ from_godown_id: e.target.value }); setLines((ls) => ls.map((l) => ({ ...l, from_sub_location_id: '' }))) }}>
                <option value="">Select…</option>
                {godowns.data?.map((g) => <option key={g.id} value={g.id}>{g.code} · {g.name}</option>)}
              </NativeSelect>
            </div>
            <div className="space-y-1">
              <Label htmlFor="to_godown">To godown</Label>
              <NativeSelect id="to_godown" value={header.to_godown_id} disabled={!editable} onChange={(e) => { setH({ to_godown_id: e.target.value }); setLines((ls) => ls.map((l) => ({ ...l, to_sub_location_id: '' }))) }}>
                <option value="">Select…</option>
                {toChoices?.map((g) => <option key={g.id} value={g.id}>{g.code} · {g.name}</option>)}
              </NativeSelect>
            </div>
            <label className="flex items-end gap-2 pb-2 text-sm">
              <Checkbox checked={header.two_step} disabled={!editable} onCheckedChange={(v) => setH({ two_step: v === true })} aria-label="Two-step transfer" />
              <span>Two-step (dispatch now, receive later)</span>
            </label>
            <div className="space-y-1 sm:col-span-4">
              <Label htmlFor="remarks">Remarks</Label>
              <Input id="remarks" value={header.remarks} disabled={!editable} onChange={(e) => setH({ remarks: e.target.value })} />
            </div>
          </CardContent>
        </Card>

        <Card className="mt-4">
          <CardHeader className="pb-2"><CardTitle>Items</CardTitle></CardHeader>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[48rem] text-sm">
              <thead className="border-y border-slate-200 bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="w-8 px-2 py-2">#</th>
                  <th className="min-w-64 px-2 py-2">Item</th>
                  <th className="w-32 px-2 py-2">From rack</th>
                  <th className="w-32 px-2 py-2">To rack</th>
                  {editable && <th className="w-24 px-2 py-2 text-right">Available</th>}
                  <th className="w-24 px-2 py-2 text-right">Qty</th>
                  <th className="w-14 px-2 py-2">Unit</th>
                  {status === 'posted' && <th className="w-28 px-2 py-2 text-right">Unit cost</th>}
                  {editable && <th className="w-10" />}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {lines.map((l, i) => {
                  const avail = available(l)
                  const short = editable && l.item && num(l.qty) > avail
                  return (
                    <tr key={l.key} data-testid="st-line">
                      <td className="px-2 py-1.5 text-slate-400">{i + 1}</td>
                      <td className="px-2 py-1.5">
                        {editable ? <ItemPicker value={l.item} onPick={(it) => pickItem(l.key, it)} /> : <span><span className="font-mono text-xs text-slate-500">{l.item?.code}</span> {l.item?.name}</span>}
                      </td>
                      <td className="px-2 py-1.5">
                        {editable ? (
                          <NativeSelect value={l.from_sub_location_id} aria-label="From rack" disabled={!header.from_godown_id} onChange={(e) => setLine(l.key, { from_sub_location_id: e.target.value })}>
                            <option value="">—</option>
                            {fromRacks.data?.map((s) => <option key={s.id} value={s.id}>{s.code}</option>)}
                          </NativeSelect>
                        ) : fromRack(l.from_sub_location_id) || '—'}
                      </td>
                      <td className="px-2 py-1.5">
                        {editable ? (
                          <NativeSelect value={l.to_sub_location_id} aria-label="To rack" disabled={!header.to_godown_id} onChange={(e) => setLine(l.key, { to_sub_location_id: e.target.value })}>
                            <option value="">—</option>
                            {toRacks.data?.filter((s) => s.is_active).map((s) => <option key={s.id} value={s.id}>{s.code}</option>)}
                          </NativeSelect>
                        ) : toRack(l.to_sub_location_id) || '—'}
                      </td>
                      {editable && <td className={`px-2 py-1.5 text-right tabular-nums ${short ? 'font-semibold text-danger' : 'text-slate-500'}`}>{l.item ? formatQty(avail) : ''}</td>}
                      <td className="px-2 py-1.5 text-right">
                        {editable ? <Input id={`qty-${l.key}`} aria-label="Quantity" inputMode="decimal" className="text-right" value={l.qty} onChange={(e) => setLine(l.key, { qty: e.target.value })} /> : formatQty(num(l.qty))}
                      </td>
                      <td className="px-2 py-1.5 text-slate-500">{l.uom_code}</td>
                      {status === 'posted' && <td className="px-2 py-1.5 text-right tabular-nums text-slate-500">{l.unit_cost != null ? Number(l.unit_cost).toFixed(4) : ''}</td>}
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
          <div className="flex justify-end border-t border-slate-100 p-4 text-sm">
            <span className="text-slate-500">Total qty&nbsp;</span><span className="font-semibold tabular-nums" data-testid="st-total-qty">{formatQty(totalQty)}</span>
          </div>
        </Card>
      </div>

      <PrintDoc
        title="Stock Transfer"
        docNo={loaded?.doc_no ?? null}
        status={inTransit ? 'in transit' : status}
        fields={[['Date', formatDate(header.doc_date)], ['Mode', header.two_step ? 'Two-step' : 'Direct'], ['From', gName(header.from_godown_id)], ['To', gName(header.to_godown_id)]]}
        columns={[{ header: '#' }, { header: 'Item' }, { header: 'From rack' }, { header: 'To rack' }, { header: 'Qty', align: 'right' }, { header: 'Unit' }]}
        rows={filled.map((l, i) => [i + 1, `${l.item!.code} ${l.item!.name}`, fromRack(l.from_sub_location_id), toRack(l.to_sub_location_id), formatQty(num(l.qty)), l.uom_code])}
        totals={[['Total qty', formatQty(totalQty)]]}
        notes={header.remarks}
        signatures={['Dispatched by', 'Received by', 'Approved by']}
      />

      {confirm && (
        <Dialog open onOpenChange={(o) => !o && setConfirm(null)}>
          <DialogContent className="max-w-sm">
            <DialogTitle>{confirm === 'post' ? (header.two_step ? 'Dispatch this transfer?' : 'Post this transfer?') : confirm === 'receive' ? 'Receive this transfer?' : 'Cancel this draft?'}</DialogTitle>
            <p className="text-sm text-slate-600">
              {confirm === 'post' && (header.two_step
                ? `${formatQty(totalQty)} units leave ${gName(header.from_godown_id)} now and stay in transit until someone receives them at ${gName(header.to_godown_id)}.`
                : `${formatQty(totalQty)} units move from ${gName(header.from_godown_id)} to ${gName(header.to_godown_id)} at average cost. A posted transfer cannot be edited.`)}
              {confirm === 'receive' && `The goods are added to ${gName(header.to_godown_id)}.`}
              {confirm === 'cancel' && 'The draft keeps its number but is marked cancelled and can no longer be edited or posted.'}
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <Button variant="outline" onClick={() => setConfirm(null)}>Back</Button>
              {confirm === 'post' && <Button onClick={onPost}>{header.two_step ? 'Dispatch' : 'Post transfer'}</Button>}
              {confirm === 'receive' && <Button onClick={onReceive}>Receive</Button>}
              {confirm === 'cancel' && <Button variant="destructive" onClick={onCancelDoc}>Cancel draft</Button>}
            </div>
          </DialogContent>
        </Dialog>
      )}
    </div>
  )
}
