import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { ArrowLeft, Ban, CheckCircle2, Printer, Save } from 'lucide-react'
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
import { DocStatusBadge, type DocStatus } from '@/features/docs/DocStatusBadge'
import { Attachments } from '@/features/docs/Attachments'
import { PrintDoc } from '@/features/docs/PrintDoc'
import { docTotals, lineAmounts } from '@/features/docs/lineMath'
import { friendlyDocError } from '@/features/docs/errors'
import { SupplierPanel } from './lookups'
import { todayPk } from '@/lib/dates'

interface Returnable {
  grn_line_id: string
  line_no: number
  item_code: string
  item_name: string
  uom: string | null
  sub_location_code: string | null
  qty: number
  returned: number
  returnable: number
  unit_price: number
  discount_pct: number
  tax_pct: number
}
interface GrnOption { id: string; doc_no: string; doc_date: string; supplier_invoice_no: string | null; supplier_id: string; suppliers: { name: string } | null; godowns: { code: string; name: string } | null }

const REASONS = ['Damaged', 'Wrong item', 'Excess quantity', 'Quality issue', 'Expired', 'Short shelf life']
const today = todayPk
const num = (s: string | undefined) => (!s ? 0 : Number(s))
const GRN_SELECT = 'id, doc_no, doc_date, supplier_invoice_no, supplier_id, suppliers!grn_header_supplier_id_shop_id_fkey(name), godowns!grn_header_godown_id_shop_id_fkey(code, name)'

export function PurchaseReturnFormPage() {
  const { id: routeId } = useParams()
  const [params] = useSearchParams()
  const isNew = !routeId || routeId === 'new'
  const navigate = useNavigate()
  const qc = useQueryClient()
  const { shop, can, userId, settings } = useAuth()
  const currency = settings?.currency ?? 'PKR'

  const [grnId, setGrnId] = useState(params.get('grn') ?? '')
  const [grnSearch, setGrnSearch] = useState('')
  const [docDate, setDocDate] = useState(today())
  const [reason, setReason] = useState('')
  const [remarks, setRemarks] = useState('')
  const [qtys, setQtys] = useState<Record<string, string>>({})
  const [loaded, setLoaded] = useState<{ id: string; doc_no: string; status: DocStatus; created_by: string | null; posted_at: string | null; cancelled_at: string | null } | null>(null)
  const [busy, setBusy] = useState(false)
  const [confirm, setConfirm] = useState<'post' | 'cancel' | null>(null)
  const [dirty, setDirty] = useState(false)

  const doc = useQuery({
    queryKey: ['pr_doc', routeId],
    enabled: !isNew && Boolean(shop),
    queryFn: async () => {
      const h = unwrap(await supabase.from('purchase_return_header').select('*').eq('id', routeId!).maybeSingle())
      if (!h) return null
      const l = unwrap(await supabase.from('purchase_return_lines').select('grn_line_id, qty, unit_cost').eq('return_id', routeId!))
      return { h, l: l as { grn_line_id: string; qty: number }[] }
    },
  })
  useEffect(() => {
    if (!doc.data) return
    const { h, l } = doc.data
    setLoaded({ id: h.id, doc_no: h.doc_no, status: h.status, created_by: h.created_by, posted_at: h.posted_at, cancelled_at: h.cancelled_at })
    setGrnId(h.grn_id); setDocDate(h.doc_date); setReason(h.reason); setRemarks(h.remarks ?? '')
    setQtys(Object.fromEntries(l.map((r) => [r.grn_line_id, String(Number(r.qty))])))
    setDirty(false)
  }, [doc.data])

  const grnOptions = useQuery({
    queryKey: ['grn_header', 'posted_for_return', shop?.id, grnSearch],
    enabled: isNew && Boolean(shop),
    queryFn: async () => {
      let q = supabase.from('grn_header').select(GRN_SELECT).eq('shop_id', shop!.id).eq('status', 'posted').order('doc_date', { ascending: false }).limit(50)
      const term = grnSearch.trim().replace(/[%,()]/g, ' ')
      if (term) q = q.or(`doc_no.ilike.%${term}%,supplier_invoice_no.ilike.%${term}%`)
      return unwrap(await q) as unknown as GrnOption[]
    },
  })
  const grn = useQuery({
    queryKey: ['grn_header', 'one', grnId],
    enabled: Boolean(grnId),
    queryFn: async () => unwrap(await supabase.from('grn_header').select(GRN_SELECT).eq('id', grnId).maybeSingle()) as unknown as GrnOption | null,
  })
  const returnable = useQuery({
    queryKey: ['grn_returnable', grnId],
    enabled: Boolean(grnId),
    queryFn: async () => (unwrap(await supabase.rpc('grn_returnable', { p_grn: grnId })) as Returnable[]).map((r) => ({
      ...r, qty: Number(r.qty), returned: Number(r.returned), returnable: Number(r.returnable),
      unit_price: Number(r.unit_price), discount_pct: Number(r.discount_pct), tax_pct: Number(r.tax_pct),
    })),
  })

  const status: DocStatus = loaded?.status ?? 'draft'
  const editable = status === 'draft' && (isNew ? can('purchase_return', 'create') : can('purchase_return', 'edit') || (can('purchase_return', 'create') && loaded?.created_by === userId))
  const rows = returnable.data ?? []
  const chosen = rows.filter((r) => num(qtys[r.grn_line_id]) > 0)
  const totals = useMemo(() => docTotals(chosen.map((r) => ({ qty: num(qtys[r.grn_line_id]), unit_price: r.unit_price, discount_pct: r.discount_pct, tax_pct: r.tax_pct }))), [chosen, qtys])

  const validate = (): string | null => {
    if (!grnId) return 'Pick the GRN the goods came on.'
    if (!reason.trim()) return 'Enter a reason for the return.'
    if (!chosen.length) return 'Enter a return quantity on at least one line.'
    for (const r of rows) {
      const q = num(qtys[r.grn_line_id])
      if (q < 0 || Number.isNaN(q)) return `Line ${r.line_no}: quantity is not valid.`
      if (status === 'draft' && q > r.returnable) return `Line ${r.line_no}: only ${formatQty(r.returnable)} can still be returned.`
    }
    return null
  }

  const save = async (): Promise<string | null> => {
    const problem = validate()
    if (problem) { toast.error(problem); return null }
    const { data, error } = await supabase.rpc('save_purchase_return', {
      p_doc: { id: loaded?.id ?? null, doc_date: docDate, grn_id: grnId, reason: reason.trim(), remarks },
      p_lines: chosen.map((r) => ({ grn_line_id: r.grn_line_id, qty: num(qtys[r.grn_line_id]) })),
    })
    if (error) { toast.error(friendlyDocError(error.message)); return null }
    return data as string
  }
  const after = (id: string) => {
    qc.invalidateQueries({ queryKey: ['purchase_return_header'] })
    qc.invalidateQueries({ queryKey: ['pr_doc', id] })
    qc.invalidateQueries({ queryKey: ['grn_returnable'] })
    qc.invalidateQueries({ queryKey: ['supplier_panel'] })
    setDirty(false)
    if (isNew) navigate(`/txn/purchase-returns/${id}`, { replace: true })
  }
  const onSave = async () => {
    setBusy(true)
    const id = await save()
    setBusy(false)
    if (!id) return
    toast.success('Draft saved')
    after(id)
  }
  const onPost = async () => {
    setConfirm(null)
    setBusy(true)
    const id = dirty || isNew ? await save() : loaded!.id
    if (!id) return setBusy(false)
    const { data, error } = await supabase.rpc('post_purchase_return', { p_id: id })
    setBusy(false)
    if (error) toast.error(friendlyDocError(error.message))
    else toast.success(`Purchase return ${data} posted`)
    after(id)
  }
  const onCancelDoc = async () => {
    setConfirm(null)
    const { error } = await supabase.rpc('cancel_document', { p_doc_type: 'PR', p_id: loaded!.id })
    if (error) return void toast.error(friendlyDocError(error.message))
    toast.success('Draft cancelled')
    after(loaded!.id)
  }

  if (!isNew && doc.isLoading) return <p className="text-slate-500">Loading…</p>
  if (!isNew && !doc.data) return <p className="text-slate-500">Return not found. <Link className="text-accent" to="/txn/purchase-returns">Back to returns</Link></p>
  const g = grn.data

  return (
    <div>
      <div className="no-print">
        <PageHeader
          title={isNew ? 'New purchase return' : `Purchase return ${loaded?.doc_no ?? ''}`}
          description={isNew ? 'Return goods from a posted GRN. Stock goes out of the same godown and rack at the GRN cost.' : undefined}
          actions={
            <>
              <Button variant="outline" asChild><Link to="/txn/purchase-returns"><ArrowLeft className="h-4 w-4" /> Returns</Link></Button>
              {!isNew && can('purchase_return', 'print') && <Button variant="outline" onClick={() => window.print()}><Printer className="h-4 w-4" /> Print</Button>}
              {!isNew && status === 'draft' && can('purchase_return', 'delete') && <Button variant="outline" disabled={busy} onClick={() => setConfirm('cancel')}><Ban className="h-4 w-4" /> Cancel draft</Button>}
              {editable && <Button variant="outline" disabled={busy} onClick={onSave}><Save className="h-4 w-4" /> Save draft</Button>}
              {editable && can('purchase_return', 'post') && <Button disabled={busy} onClick={() => { const p = validate(); if (p) toast.error(p); else setConfirm('post') }}><CheckCircle2 className="h-4 w-4" /> Post</Button>}
            </>
          }
        />
        {loaded && (
          <div className="mb-4 flex flex-wrap items-center gap-3 text-sm text-slate-600">
            <DocStatusBadge status={status} />
            {loaded.posted_at && <span>Posted {formatDateTime(loaded.posted_at)}</span>}
            {loaded.cancelled_at && <span>Cancelled {formatDateTime(loaded.cancelled_at)}</span>}
          </div>
        )}

        <div className="grid gap-4 lg:grid-cols-[1fr_18rem]">
          <Card>
            <CardContent className="grid gap-3 pt-5 sm:grid-cols-3">
              <div className="space-y-1">
                <Label htmlFor="doc_date">Date</Label>
                <Input id="doc_date" type="date" value={docDate} disabled={!editable} onChange={(e) => { setDocDate(e.target.value); setDirty(true) }} />
              </div>
              <div className="space-y-1 sm:col-span-2">
                <Label htmlFor="grn">GRN</Label>
                {isNew ? (
                  <div className="flex gap-2">
                    <Input placeholder="Search GRN no. or invoice" className="w-48" value={grnSearch} onChange={(e) => setGrnSearch(e.target.value)} aria-label="Search GRN" />
                    <NativeSelect id="grn" value={grnId} onChange={(e) => { setGrnId(e.target.value); setQtys({}); setDirty(true) }}>
                      <option value="">Select posted GRN…</option>
                      {g && !grnOptions.data?.some((o) => o.id === g.id) && <option value={g.id}>{g.doc_no} · {g.suppliers?.name}</option>}
                      {grnOptions.data?.map((o) => <option key={o.id} value={o.id}>{o.doc_no} · {formatDate(o.doc_date)} · {o.suppliers?.name}</option>)}
                    </NativeSelect>
                  </div>
                ) : (
                  <p className="py-2 text-sm"><Link className="font-mono text-accent" to={`/txn/grn/${grnId}`}>{g?.doc_no}</Link> · {formatDate(g?.doc_date)}</p>
                )}
              </div>
              {g && (
                <p className="text-sm text-slate-600 sm:col-span-3">
                  Supplier <b>{g.suppliers?.name}</b> · Godown <b>{g.godowns?.code}</b>{g.supplier_invoice_no && <> · Supplier invoice {g.supplier_invoice_no}</>}
                </p>
              )}
              <div className="space-y-1">
                <Label htmlFor="reason">Reason</Label>
                <Input id="reason" list="return-reasons" value={reason} disabled={!editable} onChange={(e) => { setReason(e.target.value); setDirty(true) }} />
                <datalist id="return-reasons">{REASONS.map((r) => <option key={r} value={r} />)}</datalist>
              </div>
              <div className="space-y-1 sm:col-span-2">
                <Label htmlFor="remarks">Remarks</Label>
                <Input id="remarks" value={remarks} disabled={!editable} onChange={(e) => { setRemarks(e.target.value); setDirty(true) }} />
              </div>
            </CardContent>
          </Card>
          <SupplierPanel supplierId={g?.supplier_id ?? ''} currency={currency} />
        </div>

        <Card className="mt-4">
          <CardHeader className="pb-2"><CardTitle>Lines from the GRN</CardTitle></CardHeader>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[48rem] text-sm">
              <thead className="border-y border-slate-200 bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-2 py-2">#</th><th className="px-2 py-2">Item</th><th className="px-2 py-2">Rack</th>
                  <th className="px-2 py-2 text-right">Received</th><th className="px-2 py-2 text-right">Returned</th><th className="px-2 py-2 text-right">Returnable</th>
                  <th className="w-28 px-2 py-2 text-right">Return qty</th><th className="px-2 py-2 text-right">Price</th><th className="px-2 py-2 text-right">Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {!grnId && <tr><td colSpan={9} className="py-6 text-center text-slate-400">Pick a GRN to see its lines</td></tr>}
                {rows.map((r) => {
                  const q = num(qtys[r.grn_line_id])
                  const a = lineAmounts({ qty: q, unit_price: r.unit_price, discount_pct: r.discount_pct, tax_pct: r.tax_pct })
                  const over = status === 'draft' && q > r.returnable
                  return (
                    <tr key={r.grn_line_id} data-testid="pr-line">
                      <td className="px-2 py-1.5 text-slate-400">{r.line_no}</td>
                      <td className="px-2 py-1.5"><span className="whitespace-nowrap font-mono text-xs text-slate-500">{r.item_code}</span> {r.item_name}</td>
                      <td className="px-2 py-1.5">{r.sub_location_code ?? '—'}</td>
                      <td className="px-2 py-1.5 text-right tabular-nums">{formatQty(r.qty)} <span className="text-xs text-slate-400">{r.uom}</span></td>
                      <td className="px-2 py-1.5 text-right tabular-nums">{formatQty(r.returned)}</td>
                      <td className="px-2 py-1.5 text-right tabular-nums">{formatQty(r.returnable)}</td>
                      <td className="px-2 py-1.5 text-right">
                        {editable ? (
                          <Input aria-label={`Return qty line ${r.line_no}`} inputMode="decimal" className={`text-right ${over ? 'border-danger' : ''}`} value={qtys[r.grn_line_id] ?? ''}
                            disabled={r.returnable <= 0} placeholder={r.returnable <= 0 ? '—' : '0'}
                            onChange={(e) => { setQtys((m) => ({ ...m, [r.grn_line_id]: e.target.value })); setDirty(true) }} />
                        ) : formatQty(q)}
                      </td>
                      <td className="px-2 py-1.5 text-right tabular-nums">{r.unit_price.toFixed(2)}</td>
                      <td className="px-2 py-1.5 text-right font-medium tabular-nums">{q > 0 ? a.amount.toFixed(2) : ''}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          <div className="grid gap-4 border-t border-slate-100 p-4 sm:grid-cols-2">
            <div>
              {loaded ? (
                <>
                  <p className="mb-2 text-sm font-medium">Attachments</p>
                  <Attachments folder="purchase_return" docId={loaded.id} canAdd={status !== 'cancelled' && (can('purchase_return', 'create') || can('purchase_return', 'edit'))} canRemove={editable} />
                </>
              ) : <p className="text-sm text-slate-400">Save the draft to attach a debit note or photos.</p>}
            </div>
            <dl className="ml-auto w-full max-w-xs space-y-1 text-sm">
              <div className="flex justify-between"><dt className="text-slate-500">Qty returned</dt><dd className="tabular-nums">{formatQty(totals.qty)}</dd></div>
              <div className="flex justify-between"><dt className="text-slate-500">Gross</dt><dd className="tabular-nums">{formatAmount(totals.gross, currency)}</dd></div>
              <div className="flex justify-between"><dt className="text-slate-500">Discount</dt><dd className="tabular-nums">− {formatAmount(totals.discount, currency)}</dd></div>
              <div className="flex justify-between"><dt className="text-slate-500">Tax</dt><dd className="tabular-nums">{formatAmount(totals.tax, currency)}</dd></div>
              <div className="flex justify-between border-t border-slate-200 pt-1 text-base font-semibold"><dt>Debit to supplier</dt><dd className="tabular-nums" data-testid="pr-net">{formatAmount(totals.net, currency)}</dd></div>
            </dl>
          </div>
        </Card>
      </div>

      <PrintDoc
        title="Purchase Return"
        docNo={loaded?.doc_no ?? null}
        status={status}
        fields={[['Date', formatDate(docDate)], ['Supplier', g?.suppliers?.name ?? ''], ['Against GRN', g?.doc_no ?? ''], ['Godown', g?.godowns?.name ?? ''], ['Reason', reason]]}
        columns={[{ header: '#' }, { header: 'Item' }, { header: 'Rack' }, { header: 'Qty', align: 'right' }, { header: 'Unit' }, { header: 'Price', align: 'right' }, { header: 'Amount', align: 'right' }]}
        rows={chosen.map((r, i) => {
          const q = num(qtys[r.grn_line_id])
          return [i + 1, `${r.item_code} ${r.item_name}`, r.sub_location_code ?? '', formatQty(q), r.uom ?? '', r.unit_price.toFixed(2),
            lineAmounts({ qty: q, unit_price: r.unit_price, discount_pct: r.discount_pct, tax_pct: r.tax_pct }).amount.toFixed(2)]
        })}
        totals={[['Gross', formatAmount(totals.gross, currency)], ['Discount', formatAmount(totals.discount, currency)], ['Tax', formatAmount(totals.tax, currency)], ['Debit to supplier', formatAmount(totals.net, currency)]]}
        notes={remarks}
        signatures={['Dispatched by', 'Supplier received', 'Approved by']}
      />

      {confirm && (
        <Dialog open onOpenChange={(o) => !o && setConfirm(null)}>
          <DialogContent className="max-w-sm">
            <DialogTitle>{confirm === 'post' ? 'Post this return?' : 'Cancel this draft?'}</DialogTitle>
            <p className="text-sm text-slate-600">
              {confirm === 'post'
                ? `${formatQty(totals.qty)} units will leave ${g?.godowns?.name ?? 'the godown'} and ${formatAmount(totals.net, currency)} will be debited to ${g?.suppliers?.name ?? 'the supplier'}. A posted return cannot be edited.`
                : 'The draft keeps its number but is marked cancelled.'}
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <Button variant="outline" onClick={() => setConfirm(null)}>Back</Button>
              {confirm === 'post' ? <Button onClick={onPost}>Post return</Button> : <Button variant="destructive" onClick={onCancelDoc}>Cancel draft</Button>}
            </div>
          </DialogContent>
        </Dialog>
      )}
    </div>
  )
}
