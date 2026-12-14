import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { AlertTriangle, ArrowLeft, Ban, CheckCircle2, Plus, Printer, Receipt, Save, Trash2, Undo2, Wallet } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { unwrap } from '@/lib/api'
import { useAuth } from '@/features/auth/AuthProvider'
import { PageHeader } from '@/components/layout/AppShell'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { NativeSelect } from '@/components/ui/select'
import { Badge } from '@/components/ui/badge'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { formatAmount, formatDate, formatDateTime, formatQty } from '@/lib/utils'
import { ItemPicker, type PickedItem } from '@/features/docs/ItemPicker'
import { DocStatusBadge, type DocStatus } from '@/features/docs/DocStatusBadge'
import { PrintDoc } from '@/features/docs/PrintDoc'
import { printItem } from '@/features/docs/printItem'
import { ThermalReceipt } from '@/features/docs/ThermalReceipt'
import { docTotals, lineAmounts, round2 } from '@/features/docs/lineMath'
import { friendlyDocError } from '@/features/docs/errors'
import { useMyGodowns } from '@/features/purchase/lookups'
import { CustomerPanel, useCustomers, useStockAt } from './lookups'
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
  customer_id: string
  godown_id: string
  payment_type: 'cash' | 'credit'
  amount_received: string
  walkin_name: string
  walkin_phone: string
  remarks: string
}
interface Loaded {
  id: string
  doc_no: string
  status: DocStatus
  created_by: string | null
  posted_at: string | null
  cancelled_at: string | null
  credit_limit_exceeded: boolean
  created_by_voice: boolean
}

const today = todayPk
const blankLine = (): Line => ({ key: crypto.randomUUID(), item: null, uom_id: null, uom_code: '', sub_location_id: '', qty: '', unit_price: '', discount_pct: '0', tax_pct: '0' })
const num = (s: string) => (s === '' ? 0 : Number(s))
const locKey = (item: string, loc: string | null) => `${item}|${loc ?? ''}`

export function SalesInvoiceFormPage() {
  const { id: routeId } = useParams()
  const isNew = !routeId || routeId === 'new'
  const navigate = useNavigate()
  const qc = useQueryClient()
  const { shop, can, userId, settings } = useAuth()
  const currency = settings?.currency ?? 'PKR'

  const [header, setHeader] = useState<Header>({ doc_date: today(), customer_id: '', godown_id: '', payment_type: 'cash', amount_received: '', walkin_name: '', walkin_phone: '', remarks: '' })
  const [lines, setLines] = useState<Line[]>([blankLine()])
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [busy, setBusy] = useState(false)
  const [confirm, setConfirm] = useState<'post' | 'cancel' | null>(null)
  const [dirty, setDirty] = useState(false)
  const [tendered, setTendered] = useState('')
  const [printMode, setPrintMode] = useState<'a4' | 'thermal'>('a4')

  const customers = useCustomers()
  const godowns = useMyGodowns()
  const walkin = customers.data?.find((c) => c.customer_type === 'walk_in' && c.code.toLowerCase() === 'walkin')
  const customerId = header.customer_id || walkin?.id || ''
  const customer = customers.data?.find((c) => c.id === customerId)
  const isWalkin = customer?.customer_type === 'walk_in'

  const doc = useQuery({
    queryKey: ['si_doc', routeId],
    enabled: !isNew && Boolean(shop),
    queryFn: async () => {
      const h = unwrap(await supabase.from('sales_invoice_header').select('*').eq('id', routeId!).maybeSingle())
      if (!h) return null
      const l = unwrap(await supabase.from('sales_invoice_lines')
        .select('*, items!sales_invoice_lines_item_id_shop_id_fkey(code, name, part_no), uoms!sales_invoice_lines_uom_id_shop_id_fkey(code)')
        .eq('invoice_id', routeId!).order('line_no'))
      return { h, l }
    },
  })

  useEffect(() => {
    if (!doc.data) return
    const { h, l } = doc.data
    setLoaded({ id: h.id, doc_no: h.doc_no, status: h.status, created_by: h.created_by, posted_at: h.posted_at, cancelled_at: h.cancelled_at, credit_limit_exceeded: h.credit_limit_exceeded, created_by_voice: h.created_by_voice })
    setHeader({
      doc_date: h.doc_date, customer_id: h.customer_id, godown_id: h.godown_id, payment_type: h.payment_type,
      amount_received: h.payment_type === 'credit' && Number(h.amount_received) ? String(Number(h.amount_received)) : '',
      walkin_name: h.walkin_name ?? '', walkin_phone: h.walkin_phone ?? '', remarks: h.remarks ?? '',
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

  useEffect(() => {
    if (isNew && !header.godown_id && godowns.data?.length === 1) setHeader((h) => ({ ...h, godown_id: godowns.data![0].id }))
  }, [isNew, godowns.data, header.godown_id])

  const status: DocStatus = loaded?.status ?? 'draft'
  const editable = status === 'draft' && (isNew ? can('sales_invoice', 'create') : can('sales_invoice', 'edit') || (can('sales_invoice', 'create') && loaded?.created_by === userId))
  const filled = lines.filter((l) => l.item)
  const stock = useStockAt(header.godown_id, filled.map((l) => l.item!.id))
  const stockMap = useMemo(() => new Map((stock.data ?? []).map((s) => [locKey(s.item_id, s.sub_location_id), s])), [stock.data])
  const itemTotal = (itemId: string) => (stock.data ?? []).filter((s) => s.item_id === itemId).reduce((a, s) => a + s.qty, 0)

  // Demand per location across lines, to warn before posting.
  const shortages = useMemo(() => {
    const need = new Map<string, number>()
    for (const l of filled) need.set(locKey(l.item!.id, l.sub_location_id || null), (need.get(locKey(l.item!.id, l.sub_location_id || null)) ?? 0) + num(l.qty))
    const short = new Set<string>()
    for (const [k, q] of need) if (q > (stockMap.get(k)?.qty ?? 0)) short.add(k)
    return short
  }, [filled, stockMap])

  const totals = useMemo(
    () => docTotals(filled.map((l) => ({ qty: num(l.qty), unit_price: num(l.unit_price), discount_pct: num(l.discount_pct), tax_pct: num(l.tax_pct) }))),
    [filled],
  )
  const received = header.payment_type === 'cash' ? totals.net : Math.min(num(header.amount_received), totals.net)
  const balance = round2(totals.net - received)
  const change = header.payment_type === 'cash' && tendered ? round2(num(tendered) - totals.net) : null

  const setH = (patch: Partial<Header>) => { setHeader((h) => ({ ...h, ...patch })); setDirty(true) }
  const setLine = (key: string, patch: Partial<Line>) => { setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l))); setDirty(true) }

  const pickItem = async (key: string, it: PickedItem) => {
    // Default rack: where this item has the most stock in the godown.
    let loc = ''
    if (header.godown_id) {
      const { data } = await supabase.from('v_current_stock').select('sub_location_id, qty').eq('godown_id', header.godown_id).eq('item_id', it.id).order('qty', { ascending: false }).limit(1)
      if (data?.[0] && Number(data[0].qty) > 0) loc = data[0].sub_location_id ?? ''
    }
    setLines((ls) => {
      const next = ls.map((l) => l.key === key ? {
        ...l, item: { id: it.id, code: it.code, name: it.name, part_no: it.part_no }, uom_id: it.uom_id, uom_code: it.uom_code, sub_location_id: loc,
        unit_price: l.item?.id === it.id ? l.unit_price : String(Number(it.sale_price)),
        tax_pct: l.item?.id === it.id ? l.tax_pct : String(Number(it.tax_pct ?? settings?.default_tax_pct ?? 0)),
        qty: l.qty || '1',
      } : l)
      return next[next.length - 1].item ? [...next, blankLine()] : next
    })
    setDirty(true)
    setTimeout(() => (document.getElementById(`qty-${key}`) as HTMLInputElement | null)?.select(), 0)
  }

  const validate = (): string | null => {
    if (!customerId) return 'Pick a customer.'
    if (!header.godown_id) return 'Pick a godown.'
    if (isWalkin && header.payment_type !== 'cash') return 'Walk-in sales must be cash.'
    if (!filled.length) return 'Add at least one item.'
    for (const [i, l] of filled.entries()) {
      if (!(num(l.qty) > 0)) return `Line ${i + 1}: quantity must be above zero.`
      if (num(l.unit_price) < 0) return `Line ${i + 1}: rate cannot be negative.`
      if (num(l.discount_pct) < 0 || num(l.discount_pct) > 100) return `Line ${i + 1}: discount must be 0–100%.`
      if (num(l.tax_pct) < 0 || num(l.tax_pct) > 100) return `Line ${i + 1}: tax must be 0–100%.`
    }
    if (header.payment_type === 'credit' && num(header.amount_received) > totals.net) return 'Amount received is more than the invoice total.'
    return null
  }

  const save = async (): Promise<string | null> => {
    const problem = validate()
    if (problem) { toast.error(problem); return null }
    const { data, error } = await supabase.rpc('save_sales_invoice', {
      p_doc: {
        id: loaded?.id ?? null, doc_date: header.doc_date, customer_id: customerId, godown_id: header.godown_id,
        payment_type: header.payment_type, amount_received: header.payment_type === 'credit' ? num(header.amount_received) : 0,
        walkin_name: isWalkin ? header.walkin_name : '', walkin_phone: isWalkin ? header.walkin_phone : '', remarks: header.remarks,
      },
      p_lines: filled.map((l) => ({
        item_id: l.item!.id, sub_location_id: l.sub_location_id || null, qty: num(l.qty), uom_id: l.uom_id,
        unit_price: num(l.unit_price), discount_pct: num(l.discount_pct), tax_pct: num(l.tax_pct),
      })),
    })
    if (error) { toast.error(friendlyDocError(error.message)); return null }
    return data as string
  }
  const after = (id: string) => {
    qc.invalidateQueries({ queryKey: ['sales_invoice_header'] })
    qc.invalidateQueries({ queryKey: ['si_doc', id] })
    qc.invalidateQueries({ queryKey: ['stock_at'] })
    qc.invalidateQueries({ queryKey: ['customer_panel'] })
    setDirty(false)
    if (isNew) navigate(`/txn/sales-invoices/${id}`, { replace: true })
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
    const { data, error } = await supabase.rpc('post_sales_invoice', { p_id: id })
    setBusy(false)
    if (error) toast.error(friendlyDocError(error.message))
    else toast.success(`Invoice ${data} posted`)
    after(id)
  }
  const onCancelDoc = async () => {
    setConfirm(null)
    const { error } = await supabase.rpc('cancel_document', { p_doc_type: 'SI', p_id: loaded!.id })
    if (error) return void toast.error(friendlyDocError(error.message))
    toast.success('Draft cancelled')
    after(loaded!.id)
  }
  const print = (mode: 'a4' | 'thermal') => {
    setPrintMode(mode)
    setTimeout(() => window.print(), 100)
  }

  if (!isNew && doc.isLoading) return <p className="text-slate-500">Loading…</p>
  if (!isNew && !doc.data) return <p className="text-slate-500">Invoice not found, or you do not have access to its godown. <Link className="text-accent" to="/txn/sales-invoices">Back to invoices</Link></p>

  const godown = godowns.all?.find((g) => g.id === header.godown_id)
  const partyName = isWalkin ? [header.walkin_name || 'Walk-in customer', header.walkin_phone].filter(Boolean).join(' · ') : customer ? `${customer.code} · ${customer.name}` : ''
  const unpaidForWarning = status === 'draft' ? balance : 0
  const creditWarn = customer && !isWalkin && Number(customer.credit_limit) > 0 && status === 'draft'

  return (
    <div>
      <div className="no-print">
        <PageHeader
          title={isNew ? 'New sales invoice' : `Invoice ${loaded?.doc_no ?? ''}`}
          description={isNew ? 'Scan or search items. Save as draft, then Post to take the stock out.' : undefined}
          actions={
            <>
              <Button variant="outline" asChild><Link to="/txn/sales-invoices"><ArrowLeft className="h-4 w-4" /> Invoices</Link></Button>
              {!isNew && can('sales_invoice', 'print') && (
                <>
                  <Button variant="outline" onClick={() => print('a4')}><Printer className="h-4 w-4" /> A4</Button>
                  <Button variant="outline" onClick={() => print('thermal')}><Receipt className="h-4 w-4" /> 80 mm</Button>
                </>
              )}
              {status === 'posted' && can('sales_return', 'create') && (
                <Button variant="outline" asChild><Link to={`/txn/sales-returns/new?invoice=${loaded!.id}`}><Undo2 className="h-4 w-4" /> Return goods</Link></Button>
              )}
              {status === 'posted' && header.payment_type === 'credit' && can('customer_receipt', 'create') && (
                <Button variant="outline" asChild><Link to={`/txn/customer-receipts/new?party=${header.customer_id}`}><Wallet className="h-4 w-4" /> Receive payment</Link></Button>
              )}
              {!isNew && status === 'draft' && can('sales_invoice', 'delete') && <Button variant="outline" disabled={busy} onClick={() => setConfirm('cancel')}><Ban className="h-4 w-4" /> Cancel draft</Button>}
              {editable && <Button variant="outline" disabled={busy} onClick={onSave}><Save className="h-4 w-4" /> Save draft</Button>}
              {editable && can('sales_invoice', 'post') && <Button disabled={busy} onClick={() => { const p = validate(); if (p) toast.error(p); else setConfirm('post') }}><CheckCircle2 className="h-4 w-4" /> Post</Button>}
            </>
          }
        />
        {loaded && (
          <div className="mb-4 flex flex-wrap items-center gap-3 text-sm text-slate-600">
            <DocStatusBadge status={status} />
            {loaded.posted_at && <span>Posted {formatDateTime(loaded.posted_at)}</span>}
            {loaded.cancelled_at && <span>Cancelled {formatDateTime(loaded.cancelled_at)}</span>}
            {loaded.credit_limit_exceeded && <Badge variant="warn">Posted over credit limit</Badge>}
            {loaded.created_by_voice && <span className="text-xs">Created by voice</span>}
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
                <Label htmlFor="customer">Customer</Label>
                <NativeSelect id="customer" value={customerId} disabled={!editable} onChange={(e) => {
                  const c = customers.data?.find((x) => x.id === e.target.value)
                  setH({ customer_id: e.target.value, ...(c?.customer_type === 'walk_in' ? { payment_type: 'cash' } : {}) })
                }}>
                  {customers.data?.filter((c) => c.is_active || c.id === customerId).map((c) => <option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}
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
                <Label htmlFor="payment_type">Payment</Label>
                <NativeSelect id="payment_type" value={header.payment_type} disabled={!editable} onChange={(e) => setH({ payment_type: e.target.value as 'cash' | 'credit' })}>
                  <option value="cash">Cash</option>
                  <option value="credit" disabled={isWalkin}>Credit{isWalkin ? ' (not for walk-in)' : ''}</option>
                </NativeSelect>
              </div>
              {isWalkin ? (
                <>
                  <div className="space-y-1">
                    <Label htmlFor="walkin_name">Name (optional)</Label>
                    <Input id="walkin_name" value={header.walkin_name} disabled={!editable} onChange={(e) => setH({ walkin_name: e.target.value })} />
                  </div>
                  <div className="space-y-1 sm:col-start-3">
                    <Label htmlFor="walkin_phone">Phone (optional)</Label>
                    <Input id="walkin_phone" value={header.walkin_phone} disabled={!editable} onChange={(e) => setH({ walkin_phone: e.target.value })} />
                  </div>
                </>
              ) : <div />}
              <div className={`space-y-1 ${isWalkin ? 'sm:col-span-2 sm:col-start-1 sm:row-start-3' : 'sm:col-span-3'}`}>
                <Label htmlFor="remarks">Remarks</Label>
                <Input id="remarks" value={header.remarks} disabled={!editable} onChange={(e) => setH({ remarks: e.target.value })} />
              </div>
            </CardContent>
          </Card>
          <CustomerPanel customer={customer} currency={currency} unpaid={unpaidForWarning} />
        </div>

        <Card className="mt-4">
          <CardHeader className="pb-2"><CardTitle>Items</CardTitle></CardHeader>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[60rem] text-sm">
              <thead className="border-y border-slate-200 bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="w-8 px-2 py-2">#</th>
                  <th className="min-w-64 px-2 py-2">Item</th>
                  <th className="w-36 px-2 py-2">Rack/shelf</th>
                  <th className="w-24 px-2 py-2 text-right">Available</th>
                  <th className="w-24 px-2 py-2 text-right">Qty</th>
                  <th className="w-14 px-2 py-2">Unit</th>
                  <th className="w-28 px-2 py-2 text-right">Rate</th>
                  <th className="w-20 px-2 py-2 text-right">Disc %</th>
                  <th className="w-20 px-2 py-2 text-right">Tax %</th>
                  <th className="w-32 px-2 py-2 text-right">Amount</th>
                  {editable && <th className="w-10" />}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {lines.map((l, i) => {
                  const a = lineAmounts({ qty: num(l.qty), unit_price: num(l.unit_price), discount_pct: num(l.discount_pct), tax_pct: num(l.tax_pct) })
                  const here = l.item ? stockMap.get(locKey(l.item.id, l.sub_location_id || null))?.qty ?? 0 : 0
                  const short = l.item && status === 'draft' && shortages.has(locKey(l.item.id, l.sub_location_id || null))
                  const locs = l.item ? (stock.data ?? []).filter((s) => s.item_id === l.item!.id) : []
                  return (
                    <tr key={l.key} data-testid="si-line">
                      <td className="px-2 py-1.5 text-slate-400">{i + 1}</td>
                      <td className="px-2 py-1.5">
                        {editable ? <ItemPicker value={l.item} onPick={(it) => pickItem(l.key, it)} /> : <span><span className="whitespace-nowrap font-mono text-xs text-slate-500">{l.item?.code}</span> {l.item?.name}</span>}
                      </td>
                      <td className="px-2 py-1.5">
                        {editable ? (
                          <NativeSelect value={l.sub_location_id} aria-label="Rack/shelf" disabled={!header.godown_id || !l.item} onChange={(e) => setLine(l.key, { sub_location_id: e.target.value })}>
                            <option value="">No rack{l.item ? ` (${formatQty(stockMap.get(locKey(l.item.id, null))?.qty ?? 0)})` : ''}</option>
                            {locs.filter((s) => s.sub_location_id).map((s) => <option key={s.sub_location_id} value={s.sub_location_id!}>{s.sub_location_code} ({formatQty(s.qty)})</option>)}
                          </NativeSelect>
                        ) : (locs.find((s) => s.sub_location_id === l.sub_location_id)?.sub_location_code ?? (l.sub_location_id ? '…' : '—'))}
                      </td>
                      <td className={`px-2 py-1.5 text-right tabular-nums ${short ? 'font-semibold text-danger' : 'text-slate-500'}`} data-testid="available">
                        {l.item && status === 'draft' ? (
                          <span title={`Godown total ${formatQty(itemTotal(l.item.id))}`}>
                            {short && <AlertTriangle className="mr-1 inline h-3.5 w-3.5" />}{formatQty(here)}
                          </span>
                        ) : ''}
                      </td>
                      <td className="px-2 py-1.5 text-right">
                        {editable ? <Input id={`qty-${l.key}`} aria-label="Quantity" inputMode="decimal" className={`text-right ${short ? 'border-danger' : ''}`} value={l.qty} onChange={(e) => setLine(l.key, { qty: e.target.value })} /> : formatQty(num(l.qty))}
                      </td>
                      <td className="px-2 py-1.5 text-slate-500">{l.uom_code}</td>
                      <td className="px-2 py-1.5 text-right">
                        {editable ? <Input aria-label="Rate" inputMode="decimal" className="text-right" value={l.unit_price} onChange={(e) => setLine(l.key, { unit_price: e.target.value })} /> : num(l.unit_price).toFixed(2)}
                      </td>
                      <td className="px-2 py-1.5 text-right">
                        {editable ? <Input aria-label="Discount %" inputMode="decimal" className="text-right" value={l.discount_pct} onChange={(e) => setLine(l.key, { discount_pct: e.target.value })} /> : num(l.discount_pct)}
                      </td>
                      <td className="px-2 py-1.5 text-right">
                        {editable ? <Input aria-label="Tax %" inputMode="decimal" className="text-right" value={l.tax_pct} onChange={(e) => setLine(l.key, { tax_pct: e.target.value })} /> : num(l.tax_pct)}
                      </td>
                      <td className="px-2 py-1.5 text-right font-medium tabular-nums">{l.item ? a.amount.toLocaleString('en-US', { minimumFractionDigits: 2 }) : ''}</td>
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
          <div className="grid gap-4 border-t border-slate-100 p-4 sm:grid-cols-2">
            <div className="space-y-2 text-sm">
              {shortages.size > 0 && status === 'draft' && (
                <p className="flex items-center gap-2 text-danger" data-testid="stock-warning">
                  <AlertTriangle className="h-4 w-4" /> Not enough stock on {shortages.size} line{shortages.size > 1 ? 's' : ''}.
                  {settings?.allow_negative_stock ? ' Negative stock is allowed in Settings.' : ' Posting will be blocked.'}
                </p>
              )}
              {creditWarn && <p className="text-slate-500">Credit limit {formatAmount(customer!.credit_limit, currency)}.</p>}
            </div>
            <dl className="ml-auto w-full max-w-xs space-y-1 text-sm">
              <div className="flex justify-between"><dt className="text-slate-500">Total qty</dt><dd className="tabular-nums">{formatQty(totals.qty)}</dd></div>
              <div className="flex justify-between"><dt className="text-slate-500">Gross</dt><dd className="tabular-nums">{formatAmount(totals.gross, currency)}</dd></div>
              <div className="flex justify-between"><dt className="text-slate-500">Discount</dt><dd className="tabular-nums">− {formatAmount(totals.discount, currency)}</dd></div>
              <div className="flex justify-between"><dt className="text-slate-500">Tax</dt><dd className="tabular-nums">{formatAmount(totals.tax, currency)}</dd></div>
              <div className="flex justify-between border-t border-slate-200 pt-1 text-base font-semibold"><dt>Total</dt><dd className="tabular-nums" data-testid="si-net">{formatAmount(totals.net, currency)}</dd></div>
              {header.payment_type === 'credit' ? (
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-slate-500"><Label htmlFor="received">Amount received</Label></dt>
                  <dd>{editable ? <Input id="received" inputMode="decimal" className="h-8 w-32 text-right" placeholder="0.00" value={header.amount_received} onChange={(e) => setH({ amount_received: e.target.value })} /> : <span className="tabular-nums">{formatAmount(received, currency)}</span>}</dd>
                </div>
              ) : (
                <>
                  <div className="flex justify-between"><dt className="text-slate-500">Received (cash)</dt><dd className="tabular-nums">{formatAmount(received, currency)}</dd></div>
                  {editable && (
                    <div className="flex items-center justify-between gap-2">
                      <dt className="text-slate-500"><Label htmlFor="tendered">Cash tendered</Label></dt>
                      <dd><Input id="tendered" inputMode="decimal" className="h-8 w-32 text-right" placeholder="optional" value={tendered} onChange={(e) => setTendered(e.target.value)} /></dd>
                    </div>
                  )}
                  {change !== null && <div className="flex justify-between"><dt className="text-slate-500">Change to return</dt><dd className={`tabular-nums ${change < 0 ? 'text-danger' : ''}`}>{formatAmount(change, currency)}</dd></div>}
                </>
              )}
              <div className="flex justify-between font-semibold"><dt>Balance</dt><dd className="tabular-nums" data-testid="si-balance">{formatAmount(balance, currency)}</dd></div>
            </dl>
          </div>
        </Card>
      </div>

      {printMode === 'a4' ? (
        <PrintDoc
          title={header.payment_type === 'cash' ? 'Cash Sales Invoice' : 'Sales Invoice'}
          docNo={loaded?.doc_no ?? null}
          status={status}
          fields={[['Date', formatDate(header.doc_date)], ['Customer', partyName], ['Payment', header.payment_type === 'cash' ? 'Cash' : `Credit${customer?.payment_terms_days ? ` (${customer.payment_terms_days} days)` : ''}`], ['Godown', godown?.name ?? '']]}
          columns={[{ header: '#' }, { header: 'Item' }, { header: 'Qty', align: 'right' }, { header: 'Unit' }, { header: 'Rate', align: 'right' }, { header: 'Disc %', align: 'right' }, { header: 'Tax %', align: 'right' }, { header: 'Amount', align: 'right' }]}
          rows={filled.map((l, i) => [i + 1, printItem(l.item!), formatQty(num(l.qty)), l.uom_code, num(l.unit_price).toFixed(2), num(l.discount_pct), num(l.tax_pct),
            lineAmounts({ qty: num(l.qty), unit_price: num(l.unit_price), discount_pct: num(l.discount_pct), tax_pct: num(l.tax_pct) }).amount.toFixed(2)])}
          totals={[['Gross', formatAmount(totals.gross, currency)], ['Discount', formatAmount(totals.discount, currency)], ['Tax', formatAmount(totals.tax, currency)], ['Total', formatAmount(totals.net, currency)], ['Received', formatAmount(received, currency)], ['Balance', formatAmount(balance, currency)]]}
          notes={header.remarks}
          signatures={['Prepared by', 'Customer signature', 'Authorised by']}
        />
      ) : (
        <ThermalReceipt
          title={header.payment_type === 'cash' ? 'Cash Sale' : 'Sales Invoice'}
          docNo={loaded?.doc_no ?? null}
          status={status}
          party={partyName}
          lines={filled.map((l) => ({
            name: `${l.item!.name}${num(l.discount_pct) ? ` (-${num(l.discount_pct)}%)` : ''}`, qty: formatQty(num(l.qty)).replace(/\.000$/, ''), rate: num(l.unit_price).toFixed(2),
            amount: lineAmounts({ qty: num(l.qty), unit_price: num(l.unit_price), discount_pct: num(l.discount_pct), tax_pct: num(l.tax_pct) }).amount.toFixed(2),
          }))}
          totals={[
            ['Items', String(filled.length)], ['Discount', totals.discount.toFixed(2)], ['Tax', totals.tax.toFixed(2)],
            [`TOTAL ${currency}`, totals.net.toFixed(2), true], ['Received', received.toFixed(2)], ['Balance', balance.toFixed(2)],
          ]}
        />
      )}

      {confirm && (
        <Dialog open onOpenChange={(o) => !o && setConfirm(null)}>
          <DialogContent className="max-w-sm">
            <DialogTitle>{confirm === 'post' ? 'Post this invoice?' : 'Cancel this draft?'}</DialogTitle>
            {confirm === 'post' ? (
              <div className="space-y-2 text-sm text-slate-600">
                <p>{formatQty(totals.qty)} units leave {godown?.name ?? 'the godown'}. {customer?.name} is charged {formatAmount(totals.net, currency)}{received > 0 ? ` and ${formatAmount(received, currency)} is recorded as received` : ''}. A posted invoice cannot be edited.</p>
                {creditWarn && <CreditCheck customerId={customer!.id} unpaid={balance} currency={currency} />}
                {shortages.size > 0 && <p className="font-medium text-danger">Some lines do not have enough stock{settings?.allow_negative_stock ? '; stock will go negative.' : ' and posting will be refused.'}</p>}
              </div>
            ) : <p className="text-sm text-slate-600">The draft keeps its number but is marked cancelled.</p>}
            <div className="mt-5 flex justify-end gap-2">
              <Button variant="outline" onClick={() => setConfirm(null)}>Back</Button>
              {confirm === 'post' ? <Button onClick={onPost}>Post invoice</Button> : <Button variant="destructive" onClick={onCancelDoc}>Cancel draft</Button>}
            </div>
          </DialogContent>
        </Dialog>
      )}
    </div>
  )
}

/** Live credit check from the server, shown in the post confirmation. */
function CreditCheck({ customerId, unpaid, currency }: { customerId: string; unpaid: number; currency: string }) {
  const { data } = useQuery({
    queryKey: ['credit_status', customerId, unpaid],
    queryFn: async () => (unwrap(await supabase.rpc('customer_credit_status', { p_customer: customerId, p_extra: unpaid })) as { balance: number; credit_limit: number; exceeds: boolean }[])[0],
  })
  if (!data?.exceeds) return null
  return (
    <p className="rounded-md bg-amber-50 p-2 font-medium text-amber-800" data-testid="credit-confirm-warning">
      Warning: this takes the customer to {formatAmount(Number(data.balance) + unpaid, currency)}, over the credit limit of {formatAmount(data.credit_limit, currency)}. You can still post.
    </p>
  )
}
