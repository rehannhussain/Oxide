import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useParams, Link } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { ArrowLeft, Ban, CheckCircle2, Plus, Printer, Save, Trash2, Undo2, Wallet } from 'lucide-react'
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
import { Attachments } from '@/features/docs/Attachments'
import { PrintDoc } from '@/features/docs/PrintDoc'
import { printItem } from '@/features/docs/printItem'
import { docTotals, lineAmounts } from '@/features/docs/lineMath'
import { friendlyDocError } from '@/features/docs/errors'
import { useMyGodowns, useSubLocations, useSuppliers, SupplierPanel } from './lookups'
import { todayPk } from '@/lib/dates'

interface Line {
  key: string
  item: { id: string; code: string; name: string; part_no?: string | null } | null
  uom_id: string | null
  uom_code: string
  sub_location_id: string
  qty: string
  unit_price: string
  discount_pct: string
  tax_pct: string
  unit_cost?: number | null
}
interface Header {
  doc_date: string
  supplier_id: string
  godown_id: string
  supplier_invoice_no: string
  supplier_invoice_date: string
  remarks: string
  freight_amount: string
}
interface Loaded {
  id: string
  doc_no: string
  status: DocStatus
  created_by: string | null
  posted_at: string | null
  cancelled_at: string | null
  created_by_voice: boolean
}

const today = todayPk
const blankLine = (): Line => ({ key: crypto.randomUUID(), item: null, uom_id: null, uom_code: '', sub_location_id: '', qty: '', unit_price: '', discount_pct: '0', tax_pct: '0' })
const num = (s: string) => (s === '' ? 0 : Number(s))

export function GrnFormPage() {
  const { id: routeId } = useParams()
  const isNew = !routeId || routeId === 'new'
  const navigate = useNavigate()
  const qc = useQueryClient()
  const { shop, can, userId, settings } = useAuth()
  const currency = settings?.currency ?? 'PKR'

  const [header, setHeader] = useState<Header>({ doc_date: today(), supplier_id: '', godown_id: '', supplier_invoice_no: '', supplier_invoice_date: today(), remarks: '', freight_amount: '' })
  const [lines, setLines] = useState<Line[]>([blankLine()])
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [busy, setBusy] = useState(false)
  const [confirm, setConfirm] = useState<'post' | 'cancel' | null>(null)
  const [dirty, setDirty] = useState(false)

  const suppliers = useSuppliers()
  const godowns = useMyGodowns()
  const subLocations = useSubLocations(header.godown_id)

  const doc = useQuery({
    queryKey: ['grn_doc', routeId],
    enabled: !isNew && Boolean(shop),
    queryFn: async () => {
      const h = unwrap(await supabase.from('grn_header').select('*').eq('id', routeId!).maybeSingle())
      if (!h) return null
      const l = unwrap(await supabase.from('grn_lines')
        .select('*, items!grn_lines_item_id_shop_id_fkey(code, name, part_no), uoms!grn_lines_uom_id_shop_id_fkey(code)')
        .eq('grn_id', routeId!).order('line_no'))
      return { h, l }
    },
  })

  useEffect(() => {
    if (!doc.data) return
    const { h, l } = doc.data
    setLoaded({ id: h.id, doc_no: h.doc_no, status: h.status, created_by: h.created_by, posted_at: h.posted_at, cancelled_at: h.cancelled_at, created_by_voice: h.created_by_voice })
    setHeader({
      doc_date: h.doc_date, supplier_id: h.supplier_id, godown_id: h.godown_id, supplier_invoice_no: h.supplier_invoice_no ?? '',
      supplier_invoice_date: h.supplier_invoice_date ?? '', remarks: h.remarks ?? '', freight_amount: h.freight_amount ? String(h.freight_amount) : '',
    })
    setLines([
      ...l.map((r: Record<string, any>) => ({ // eslint-disable-line @typescript-eslint/no-explicit-any
        key: r.id, item: { id: r.item_id, code: r.items?.code, name: r.items?.name, part_no: r.items?.part_no }, uom_id: r.uom_id, uom_code: r.uoms?.code ?? '',
        sub_location_id: r.sub_location_id ?? '', qty: String(Number(r.qty)), unit_price: String(Number(r.unit_price)),
        discount_pct: String(Number(r.discount_pct)), tax_pct: String(Number(r.tax_pct)), unit_cost: r.unit_cost,
      })),
      ...(h.status === 'draft' ? [blankLine()] : []),
    ])
    setDirty(false)
  }, [doc.data])

  // Default godown when there is only one choice.
  useEffect(() => {
    if (isNew && !header.godown_id && godowns.data?.length === 1) setHeader((h) => ({ ...h, godown_id: godowns.data![0].id }))
  }, [isNew, godowns.data, header.godown_id])

  const status: DocStatus = loaded?.status ?? 'draft'
  const editable = status === 'draft' && (isNew ? can('grn', 'create') : can('grn', 'edit') || (can('grn', 'create') && loaded?.created_by === userId))
  const filled = lines.filter((l) => l.item)
  const totals = useMemo(
    () => docTotals(filled.map((l) => ({ qty: num(l.qty), unit_price: num(l.unit_price), discount_pct: num(l.discount_pct), tax_pct: num(l.tax_pct) })), num(header.freight_amount)),
    [filled, header.freight_amount],
  )

  const setH = (patch: Partial<Header>) => { setHeader((h) => ({ ...h, ...patch })); setDirty(true) }
  const setLine = (key: string, patch: Partial<Line>) => { setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l))); setDirty(true) }
  const pickItem = (key: string, it: PickedItem) => {
    setLines((ls) => {
      const next = ls.map((l) => l.key === key ? {
        ...l, item: { id: it.id, code: it.code, name: it.name, part_no: it.part_no }, uom_id: it.uom_id, uom_code: it.uom_code,
        unit_price: l.item?.id === it.id ? l.unit_price : String(Number(it.purchase_price)),
        tax_pct: l.item?.id === it.id ? l.tax_pct : String(Number(it.tax_pct ?? settings?.default_tax_pct ?? 0)),
        qty: l.qty || '1',
      } : l)
      return next[next.length - 1].item ? [...next, blankLine()] : next
    })
    setDirty(true)
    // Move focus to the quantity of the picked line.
    setTimeout(() => (document.getElementById(`qty-${key}`) as HTMLInputElement | null)?.select(), 0)
  }

  const validate = (): string | null => {
    if (!header.supplier_id) return 'Pick a supplier.'
    if (!header.godown_id) return 'Pick a godown.'
    if (!filled.length) return 'Add at least one item.'
    for (const [i, l] of filled.entries()) {
      if (!(num(l.qty) > 0)) return `Line ${i + 1}: quantity must be above zero.`
      if (num(l.unit_price) < 0) return `Line ${i + 1}: price cannot be negative.`
      if (num(l.discount_pct) < 0 || num(l.discount_pct) > 100) return `Line ${i + 1}: discount must be 0–100%.`
      if (num(l.tax_pct) < 0 || num(l.tax_pct) > 100) return `Line ${i + 1}: tax must be 0–100%.`
    }
    if (num(header.freight_amount) < 0) return 'Freight cannot be negative.'
    return null
  }

  const save = async (): Promise<string | null> => {
    const problem = validate()
    if (problem) { toast.error(problem); return null }
    const { data, error } = await supabase.rpc('save_grn', {
      p_doc: {
        id: loaded?.id ?? null, doc_date: header.doc_date, supplier_id: header.supplier_id, godown_id: header.godown_id,
        supplier_invoice_no: header.supplier_invoice_no, supplier_invoice_date: header.supplier_invoice_date || null,
        remarks: header.remarks, freight_amount: num(header.freight_amount),
      },
      p_lines: filled.map((l) => ({
        item_id: l.item!.id, sub_location_id: l.sub_location_id || null, qty: num(l.qty), uom_id: l.uom_id,
        unit_price: num(l.unit_price), discount_pct: num(l.discount_pct), tax_pct: num(l.tax_pct),
      })),
    })
    if (error) { toast.error(friendlyDocError(error.message)); return null }
    return data as string
  }

  const onSave = async () => {
    setBusy(true)
    const id = await save()
    setBusy(false)
    if (!id) return
    toast.success('Draft saved')
    qc.invalidateQueries({ queryKey: ['grn_header'] })
    qc.invalidateQueries({ queryKey: ['grn_doc', id] })
    setDirty(false)
    if (isNew) navigate(`/txn/grn/${id}`, { replace: true })
  }

  const onPost = async () => {
    setConfirm(null)
    setBusy(true)
    const id = dirty || isNew ? await save() : loaded!.id
    if (!id) return setBusy(false)
    const { data, error } = await supabase.rpc('post_grn', { p_id: id })
    setBusy(false)
    qc.invalidateQueries({ queryKey: ['grn_header'] })
    qc.invalidateQueries({ queryKey: ['grn_doc', id] })
    qc.invalidateQueries({ queryKey: ['supplier_panel'] })
    if (error) {
      toast.error(friendlyDocError(error.message))
      if (isNew) navigate(`/txn/grn/${id}`, { replace: true })
      return
    }
    toast.success(`GRN ${data} posted`)
    setDirty(false)
    if (isNew) navigate(`/txn/grn/${id}`, { replace: true })
  }

  const onCancelDoc = async () => {
    setConfirm(null)
    setBusy(true)
    const { error } = await supabase.rpc('cancel_document', { p_doc_type: 'GRN', p_id: loaded!.id })
    setBusy(false)
    if (error) return void toast.error(friendlyDocError(error.message))
    toast.success('Draft cancelled')
    qc.invalidateQueries({ queryKey: ['grn_header'] })
    qc.invalidateQueries({ queryKey: ['grn_doc', loaded!.id] })
  }

  if (!isNew && doc.isLoading) return <p className="text-slate-500">Loading…</p>
  if (!isNew && !doc.data) return <p className="text-slate-500">GRN not found, or you do not have access to its godown. <Link className="text-accent" to="/txn/grn">Back to GRNs</Link></p>

  const supplier = suppliers.data?.find((s) => s.id === header.supplier_id)
  const godown = godowns.all?.find((g) => g.id === header.godown_id)
  const subName = (sid: string) => subLocations.data?.find((s) => s.id === sid)?.code ?? ''

  return (
    <div>
      <div className="no-print">
        <PageHeader
          title={isNew ? 'New GRN' : `GRN ${loaded?.doc_no ?? ''}`}
          description={isNew ? 'Goods received from a supplier. Save as draft, then Post to add the stock.' : undefined}
          actions={
            <>
              <Button variant="outline" asChild><Link to="/txn/grn"><ArrowLeft className="h-4 w-4" /> GRNs</Link></Button>
              {!isNew && can('grn', 'print') && <Button variant="outline" onClick={() => window.print()}><Printer className="h-4 w-4" /> Print</Button>}
              {status === 'posted' && can('purchase_return', 'create') && (
                <Button variant="outline" asChild><Link to={`/txn/purchase-returns/new?grn=${loaded!.id}`}><Undo2 className="h-4 w-4" /> Return goods</Link></Button>
              )}
              {status === 'posted' && can('supplier_payment', 'create') && (
                <Button variant="outline" asChild><Link to={`/txn/supplier-payments/new?party=${header.supplier_id}`}><Wallet className="h-4 w-4" /> Pay supplier</Link></Button>
              )}
              {!isNew && status === 'draft' && can('grn', 'delete') && (
                <Button variant="outline" disabled={busy} onClick={() => setConfirm('cancel')}><Ban className="h-4 w-4" /> Cancel draft</Button>
              )}
              {editable && <Button variant="outline" disabled={busy} onClick={onSave}><Save className="h-4 w-4" /> Save draft</Button>}
              {editable && can('grn', 'post') && <Button disabled={busy} onClick={() => { if (!validate()) setConfirm('post'); else toast.error(validate()!) }}><CheckCircle2 className="h-4 w-4" /> Post</Button>}
            </>
          }
        />

        {loaded && (
          <div className="mb-4 flex flex-wrap items-center gap-3 text-sm text-slate-600">
            <DocStatusBadge status={status} />
            {loaded.posted_at && <span>Posted {formatDateTime(loaded.posted_at)}</span>}
            {loaded.cancelled_at && <span>Cancelled {formatDateTime(loaded.cancelled_at)}</span>}
            {loaded.created_by_voice && <span className="text-xs">Created by voice</span>}
            {status !== 'draft' && <span className="text-xs text-slate-400">Posted and cancelled documents are read-only.</span>}
          </div>
        )}

        <div className="grid gap-4 lg:grid-cols-[1fr_18rem]">
          <Card>
            <CardContent className="grid gap-3 pt-5 sm:grid-cols-3">
              <div className="space-y-1">
                <Label htmlFor="doc_date">Date</Label>
                <Input id="doc_date" type="date" value={header.doc_date} disabled={!editable} onChange={(e) => setH({ doc_date: e.target.value })} />
              </div>
              <div className="space-y-1 sm:col-span-2">
                <Label htmlFor="supplier">Supplier</Label>
                <NativeSelect id="supplier" value={header.supplier_id} disabled={!editable} onChange={(e) => setH({ supplier_id: e.target.value })}>
                  <option value="">Select supplier…</option>
                  {suppliers.data?.filter((s) => s.is_active || s.id === header.supplier_id).map((s) => <option key={s.id} value={s.id}>{s.code} · {s.name}</option>)}
                </NativeSelect>
              </div>
              <div className="space-y-1">
                <Label htmlFor="godown">Godown</Label>
                <NativeSelect id="godown" value={header.godown_id} disabled={!editable} onChange={(e) => {
                  setH({ godown_id: e.target.value })
                  setLines((ls) => ls.map((l) => ({ ...l, sub_location_id: '' })))
                }}>
                  <option value="">Select godown…</option>
                  {godowns.data?.map((g) => <option key={g.id} value={g.id}>{g.code} · {g.name}</option>)}
                </NativeSelect>
              </div>
              <div className="space-y-1">
                <Label htmlFor="inv_no">Supplier invoice no.</Label>
                <Input id="inv_no" value={header.supplier_invoice_no} disabled={!editable} onChange={(e) => setH({ supplier_invoice_no: e.target.value })} />
              </div>
              <div className="space-y-1">
                <Label htmlFor="inv_date">Supplier invoice date</Label>
                <Input id="inv_date" type="date" value={header.supplier_invoice_date} disabled={!editable} onChange={(e) => setH({ supplier_invoice_date: e.target.value })} />
              </div>
              <div className="space-y-1 sm:col-span-3">
                <Label htmlFor="remarks">Remarks</Label>
                <Input id="remarks" value={header.remarks} disabled={!editable} onChange={(e) => setH({ remarks: e.target.value })} />
              </div>
            </CardContent>
          </Card>
          <SupplierPanel supplierId={header.supplier_id} currency={currency} />
        </div>

        <Card className="mt-4">
          <CardHeader className="pb-2"><CardTitle>Items</CardTitle></CardHeader>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[56rem] text-sm">
              <thead className="border-y border-slate-200 bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="w-8 px-2 py-2">#</th>
                  <th className="min-w-64 px-2 py-2">Item</th>
                  <th className="w-32 px-2 py-2">Rack/shelf</th>
                  <th className="w-24 px-2 py-2 text-right">Qty</th>
                  <th className="w-14 px-2 py-2">Unit</th>
                  <th className="w-28 px-2 py-2 text-right">Price</th>
                  <th className="w-20 px-2 py-2 text-right">Disc %</th>
                  <th className="w-20 px-2 py-2 text-right">Tax %</th>
                  <th className="w-32 px-2 py-2 text-right">Amount</th>
                  {status === 'posted' && <th className="w-28 px-2 py-2 text-right">Unit cost</th>}
                  {editable && <th className="w-10" />}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {lines.map((l, i) => {
                  const a = lineAmounts({ qty: num(l.qty), unit_price: num(l.unit_price), discount_pct: num(l.discount_pct), tax_pct: num(l.tax_pct) })
                  return (
                    <tr key={l.key} data-testid="grn-line">
                      <td className="px-2 py-1.5 text-slate-400">{i + 1}</td>
                      <td className="px-2 py-1.5">
                        {editable ? <ItemPicker value={l.item} onPick={(it) => pickItem(l.key, it)} /> : <span><span className="whitespace-nowrap font-mono text-xs text-slate-500">{l.item?.code}</span> {l.item?.name}</span>}
                      </td>
                      <td className="px-2 py-1.5">
                        {editable ? (
                          <NativeSelect value={l.sub_location_id} aria-label="Rack/shelf" onChange={(e) => setLine(l.key, { sub_location_id: e.target.value })} disabled={!header.godown_id}>
                            <option value="">—</option>
                            {subLocations.data?.map((s) => <option key={s.id} value={s.id}>{s.code}</option>)}
                          </NativeSelect>
                        ) : subName(l.sub_location_id) || '—'}
                      </td>
                      <td className="px-2 py-1.5 text-right">
                        {editable ? <Input id={`qty-${l.key}`} aria-label="Quantity" inputMode="decimal" className="text-right" value={l.qty} onChange={(e) => setLine(l.key, { qty: e.target.value })} /> : formatQty(num(l.qty))}
                      </td>
                      <td className="px-2 py-1.5 text-slate-500">{l.uom_code}</td>
                      <td className="px-2 py-1.5 text-right">
                        {editable ? <Input aria-label="Price" inputMode="decimal" className="text-right" value={l.unit_price} onChange={(e) => setLine(l.key, { unit_price: e.target.value })} /> : num(l.unit_price).toFixed(2)}
                      </td>
                      <td className="px-2 py-1.5 text-right">
                        {editable ? <Input aria-label="Discount %" inputMode="decimal" className="text-right" value={l.discount_pct} onChange={(e) => setLine(l.key, { discount_pct: e.target.value })} /> : num(l.discount_pct)}
                      </td>
                      <td className="px-2 py-1.5 text-right">
                        {editable ? <Input aria-label="Tax %" inputMode="decimal" className="text-right" value={l.tax_pct} onChange={(e) => setLine(l.key, { tax_pct: e.target.value })} /> : num(l.tax_pct)}
                      </td>
                      <td className="px-2 py-1.5 text-right font-medium tabular-nums">{l.item ? a.amount.toLocaleString('en-US', { minimumFractionDigits: 2 }) : ''}</td>
                      {status === 'posted' && <td className="px-2 py-1.5 text-right tabular-nums text-slate-500">{l.unit_cost != null ? Number(l.unit_cost).toFixed(4) : ''}</td>}
                      {editable && (
                        <td className="px-1">
                          {l.item && (
                            <Button size="sm" variant="ghost" aria-label="Remove line" onClick={() => { setLines((ls) => ls.filter((x) => x.key !== l.key)); setDirty(true) }}>
                              <Trash2 className="h-4 w-4 text-danger" />
                            </Button>
                          )}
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
          <div className="grid gap-4 border-t border-slate-100 p-4 sm:grid-cols-2">
            <div>
              {loaded ? (
                <>
                  <p className="mb-2 text-sm font-medium">Attachments</p>
                  <Attachments folder="grn" docId={loaded.id} canAdd={status !== 'cancelled' && (can('grn', 'create') || can('grn', 'edit'))} canRemove={editable} />
                </>
              ) : <p className="text-sm text-slate-400">Save the draft to attach the supplier invoice or delivery challan.</p>}
            </div>
            <dl className="ml-auto w-full max-w-xs space-y-1 text-sm" data-testid="grn-totals">
              <div className="flex justify-between"><dt className="text-slate-500">Total qty</dt><dd className="tabular-nums">{formatQty(totals.qty)}</dd></div>
              <div className="flex justify-between"><dt className="text-slate-500">Gross</dt><dd className="tabular-nums">{formatAmount(totals.gross, currency)}</dd></div>
              <div className="flex justify-between"><dt className="text-slate-500">Discount</dt><dd className="tabular-nums">− {formatAmount(totals.discount, currency)}</dd></div>
              <div className="flex justify-between"><dt className="text-slate-500">Tax</dt><dd className="tabular-nums">{formatAmount(totals.tax, currency)}</dd></div>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-slate-500"><Label htmlFor="freight">Freight</Label></dt>
                <dd>{editable ? <Input id="freight" inputMode="decimal" className="h-8 w-32 text-right" value={header.freight_amount} placeholder="0.00" onChange={(e) => setH({ freight_amount: e.target.value })} /> : <span className="tabular-nums">{formatAmount(totals.freight, currency)}</span>}</dd>
              </div>
              <div className="flex justify-between border-t border-slate-200 pt-1 text-base font-semibold"><dt>Net payable</dt><dd className="tabular-nums" data-testid="grn-net">{formatAmount(totals.net, currency)}</dd></div>
            </dl>
          </div>
        </Card>
      </div>

      <PrintDoc
        title="Goods Receipt Note"
        docNo={loaded?.doc_no ?? null}
        status={status}
        fields={[
          ['Date', formatDate(header.doc_date)], ['Supplier', supplier ? `${supplier.code} · ${supplier.name}` : ''],
          ['Godown', godown ? `${godown.code} · ${godown.name}` : ''], ['Supplier invoice', [header.supplier_invoice_no, formatDate(header.supplier_invoice_date)].filter(Boolean).join(' / ')],
        ]}
        columns={[{ header: '#' }, { header: 'Item' }, { header: 'Rack' }, { header: 'Qty', align: 'right' }, { header: 'Unit' }, { header: 'Price', align: 'right' }, { header: 'Disc %', align: 'right' }, { header: 'Tax %', align: 'right' }, { header: 'Amount', align: 'right' }]}
        rows={filled.map((l, i) => {
          const a = lineAmounts({ qty: num(l.qty), unit_price: num(l.unit_price), discount_pct: num(l.discount_pct), tax_pct: num(l.tax_pct) })
          return [i + 1, printItem(l.item!), subName(l.sub_location_id), formatQty(num(l.qty)), l.uom_code, num(l.unit_price).toFixed(2), num(l.discount_pct), num(l.tax_pct), a.amount.toFixed(2)]
        })}
        totals={[['Gross', formatAmount(totals.gross, currency)], ['Discount', formatAmount(totals.discount, currency)], ['Tax', formatAmount(totals.tax, currency)], ['Freight', formatAmount(totals.freight, currency)], ['Net payable', formatAmount(totals.net, currency)]]}
        notes={header.remarks}
        signatures={['Received by (store)', 'Checked by', 'Approved by']}
      />

      {confirm && (
        <Dialog open onOpenChange={(o) => !o && setConfirm(null)}>
          <DialogContent className="max-w-sm">
            <DialogTitle>{confirm === 'post' ? 'Post this GRN?' : 'Cancel this draft?'}</DialogTitle>
            <p className="text-sm text-slate-600">
              {confirm === 'post'
                ? `Stock of ${formatQty(totals.qty)} units will be added to ${godown?.name ?? 'the godown'} and ${formatAmount(totals.net, currency)} credited to ${supplier?.name ?? 'the supplier'}. A posted GRN cannot be edited.`
                : 'The draft keeps its number but is marked cancelled and can no longer be edited or posted.'}
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <Button variant="outline" onClick={() => setConfirm(null)}>Back</Button>
              {confirm === 'post'
                ? <Button onClick={onPost}>Post GRN</Button>
                : <Button variant="destructive" onClick={onCancelDoc}>Cancel draft</Button>}
            </div>
          </DialogContent>
        </Dialog>
      )}
    </div>
  )
}
