import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useParams, Link, useSearchParams } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { ArrowLeft, Ban, CheckCircle2, Printer, Save, Wand2 } from 'lucide-react'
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
import { formatAmount, formatDate, formatDateTime } from '@/lib/utils'
import { DocStatusBadge, type DocStatus } from '@/features/docs/DocStatusBadge'
import { PrintDoc } from '@/features/docs/PrintDoc'
import { friendlyDocError } from '@/features/docs/errors'
import { round2 } from '@/features/docs/lineMath'
import { useSuppliers, SupplierPanel } from '@/features/purchase/lookups'
import { useCustomers, CustomerPanel } from '@/features/sales/lookups'
import { METHODS } from './MoneyLists'
import { autoAllocate } from './allocate'
import { todayPk } from '@/lib/dates'

type Kind = 'SP' | 'CR'
interface Header {
  doc_date: string; party_id: string; method: 'cash' | 'bank' | 'cheque'; bank_name: string; cheque_no: string; cheque_date: string
  reference: string; amount: string; is_refund: boolean; remarks: string
}
interface OpenDoc { doc_id: string; doc_no: string; doc_date: string; due_date: string; net_amount: number; outstanding: number }
interface PostedAlloc { doc_id: string; doc_no: string; doc_date: string; amount: number }
interface Loaded { id: string; doc_no: string; status: DocStatus; created_by: string | null; posted_at: string | null; cancelled_at: string | null }

const today = todayPk
const num = (s: string) => (s === '' ? 0 : Number(s))

const CFG = {
  SP: {
    table: 'supplier_payments', iface: 'supplier_payment', party: 'supplier' as const, partyCol: 'supplier_id', base: '/txn/supplier-payments',
    noun: 'payment', title: 'Supplier Payment', docLabel: 'GRN', docPath: '/txn/grn', save: 'save_supplier_payment', post: 'post_payment',
    allocFk: 'grn_header!payment_allocations_grn_id_shop_id_fkey(doc_no, doc_date)', allocCol: 'grn_id', idCol: 'payment_id',
    refundText: 'Refund received from the supplier (e.g. after a purchase return)',
  },
  CR: {
    table: 'customer_receipts', iface: 'customer_receipt', party: 'customer' as const, partyCol: 'customer_id', base: '/txn/customer-receipts',
    noun: 'receipt', title: 'Customer Receipt', docLabel: 'Invoice', docPath: '/txn/sales-invoices', save: 'save_customer_receipt', post: 'post_receipt',
    allocFk: 'sales_invoice_header!payment_allocations_invoice_id_shop_id_fkey(doc_no, doc_date)', allocCol: 'invoice_id', idCol: 'receipt_id',
    refundText: 'Refund paid to the customer (e.g. after a sales return)',
  },
}

export function MoneyDocFormPage({ kind }: { kind: Kind }) {
  const c = CFG[kind]
  const { id: routeId } = useParams()
  const [params] = useSearchParams()
  const isNew = !routeId || routeId === 'new'
  const navigate = useNavigate()
  const qc = useQueryClient()
  const { shop, can, userId, settings } = useAuth()
  const currency = settings?.currency ?? 'PKR'

  const [header, setHeader] = useState<Header>({
    doc_date: today(), party_id: params.get('party') ?? '', method: 'cash', bank_name: '', cheque_no: '', cheque_date: '',
    reference: '', amount: '', is_refund: false, remarks: '',
  })
  const [alloc, setAlloc] = useState<Record<string, string>>({})
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [busy, setBusy] = useState(false)
  const [confirm, setConfirm] = useState<'post' | 'cancel' | null>(null)
  const [dirty, setDirty] = useState(false)

  const suppliers = useSuppliers()
  const customers = useCustomers()
  const parties = (kind === 'SP' ? suppliers.data : customers.data?.filter((x) => x.customer_type !== 'walk_in')) as { id: string; code: string; name: string; is_active: boolean }[] | undefined

  const doc = useQuery({
    queryKey: [c.table + '_doc', routeId],
    enabled: !isNew && Boolean(shop),
    queryFn: async () => {
      const h = unwrap(await supabase.from(c.table).select('*').eq('id', routeId!).maybeSingle())
      if (!h) return null
      const a = unwrap(await supabase.from('payment_allocations').select(`${c.allocCol}, amount, ${c.allocFk}`).eq(c.idCol, routeId!))
      return { h, a: a as unknown as Record<string, any>[] } // eslint-disable-line @typescript-eslint/no-explicit-any
    },
  })

  useEffect(() => {
    if (!doc.data) return
    const { h, a } = doc.data
    setLoaded({ id: h.id, doc_no: h.doc_no, status: h.status, created_by: h.created_by, posted_at: h.posted_at, cancelled_at: h.cancelled_at })
    setHeader({
      doc_date: h.doc_date, party_id: h[c.partyCol], method: h.method, bank_name: h.bank_name ?? '', cheque_no: h.cheque_no ?? '',
      cheque_date: h.cheque_date ?? '', reference: h.reference ?? '', amount: String(Number(h.amount)), is_refund: h.is_refund, remarks: h.remarks ?? '',
    })
    setAlloc(Object.fromEntries(a.map((r) => [r[c.allocCol], String(Number(r.amount))])))
    setDirty(false)
  }, [doc.data, c.allocCol, c.partyCol])

  const status: DocStatus = loaded?.status ?? 'draft'
  const editable = status === 'draft' && (isNew ? can(c.iface, 'create') : can(c.iface, 'edit') || (can(c.iface, 'create') && loaded?.created_by === userId))

  // Open documents of the party (drafts' own allocations do not count against them until posted).
  const open = useQuery({
    queryKey: ['open_documents', c.party, header.party_id],
    enabled: Boolean(header.party_id) && status === 'draft',
    queryFn: async () => (unwrap(await supabase.rpc('open_documents', { p_party_type: c.party, p_party_id: header.party_id })) as OpenDoc[])
      .map((d) => ({ ...d, net_amount: Number(d.net_amount), outstanding: Number(d.outstanding) })),
  })
  const posted: PostedAlloc[] = useMemo(() => (status === 'draft' ? [] : (doc.data?.a ?? []).map((r) => {
    const d = r.grn_header ?? r.sales_invoice_header
    return { doc_id: r[c.allocCol], doc_no: d?.doc_no, doc_date: d?.doc_date, amount: Number(r.amount) }
  })), [status, doc.data, c.allocCol])

  const amount = num(header.amount)
  const allocated = round2(header.is_refund ? 0 : status === 'draft'
    ? (open.data ?? []).reduce((s, d) => s + num(alloc[d.doc_id] ?? ''), 0)
    : posted.reduce((s, p) => s + p.amount, 0))
  const onAccount = round2(amount - allocated)

  const setH = (patch: Partial<Header>) => { setHeader((h) => ({ ...h, ...patch })); setDirty(true) }
  const setA = (id: string, v: string) => { setAlloc((a) => ({ ...a, [id]: v })); setDirty(true) }
  const onAuto = () => {
    if (!open.data) return
    setAlloc(autoAllocate(amount, open.data))
    setDirty(true)
  }

  const validate = (): string | null => {
    if (!header.party_id) return `Pick a ${c.party}.`
    if (!(amount > 0)) return 'Enter an amount above zero.'
    if (header.method === 'cheque' && !header.cheque_no.trim()) return 'Enter the cheque number.'
    if (header.method === 'bank' && !header.bank_name.trim()) return 'Enter the bank name.'
    if (!header.is_refund) {
      for (const d of open.data ?? []) {
        const v = num(alloc[d.doc_id] ?? '')
        if (v < 0) return `${d.doc_no}: allocation cannot be negative.`
        if (v > d.outstanding + 0.001) return `${d.doc_no}: only ${formatAmount(d.outstanding, currency)} is still open.`
      }
      if (allocated > amount + 0.001) return `Allocated ${formatAmount(allocated, currency)} is more than the amount.`
    }
    return null
  }

  const save = async (): Promise<string | null> => {
    const problem = validate()
    if (problem) { toast.error(problem); return null }
    const { data, error } = await supabase.rpc(c.save, {
      p_doc: {
        id: loaded?.id ?? null, doc_date: header.doc_date, party_id: header.party_id, method: header.method,
        bank_name: header.method === 'cash' ? '' : header.bank_name, cheque_no: header.method === 'cheque' ? header.cheque_no : '',
        cheque_date: header.method === 'cheque' ? header.cheque_date || null : null, reference: header.reference,
        amount, is_refund: header.is_refund, remarks: header.remarks,
      },
      p_allocations: header.is_refund ? [] : (open.data ?? []).filter((d) => num(alloc[d.doc_id] ?? '') > 0).map((d) => ({ doc_id: d.doc_id, amount: num(alloc[d.doc_id]) })),
    })
    if (error) { toast.error(friendlyDocError(error.message)); return null }
    return data as string
  }

  const refresh = (id: string) => {
    qc.invalidateQueries({ queryKey: [c.table] })
    qc.invalidateQueries({ queryKey: [c.table + '_doc', id] })
    qc.invalidateQueries({ queryKey: ['open_documents'] })
    qc.invalidateQueries({ queryKey: ['supplier_panel'] })
    qc.invalidateQueries({ queryKey: ['customer_panel'] })
  }

  const onSave = async () => {
    setBusy(true)
    const id = await save()
    setBusy(false)
    if (!id) return
    toast.success('Draft saved')
    refresh(id)
    setDirty(false)
    if (isNew) navigate(`${c.base}/${id}`, { replace: true })
  }

  const onPost = async () => {
    setConfirm(null)
    setBusy(true)
    const id = dirty || isNew ? await save() : loaded!.id
    if (!id) return setBusy(false)
    const { data, error } = await supabase.rpc(c.post, { p_id: id })
    setBusy(false)
    refresh(id)
    if (isNew) navigate(`${c.base}/${id}`, { replace: true })
    if (error) return void toast.error(friendlyDocError(error.message))
    toast.success(`${c.title} ${data} posted`)
    setDirty(false)
  }

  const onCancelDoc = async () => {
    setConfirm(null)
    setBusy(true)
    const { error } = await supabase.rpc('cancel_document', { p_doc_type: kind, p_id: loaded!.id })
    setBusy(false)
    if (error) return void toast.error(friendlyDocError(error.message))
    toast.success('Draft cancelled')
    refresh(loaded!.id)
  }

  if (!isNew && doc.isLoading) return <p className="text-slate-500">Loading…</p>
  if (!isNew && !doc.data) return <p className="text-slate-500">Voucher not found. <Link className="text-accent" to={c.base}>Back</Link></p>

  const party = parties?.find((p) => p.id === header.party_id)
  const customer = customers.data?.find((x) => x.id === header.party_id)
  const rowsForPrint = status === 'draft'
    ? (open.data ?? []).filter((d) => num(alloc[d.doc_id] ?? '') > 0).map((d) => ({ doc_no: d.doc_no, doc_date: d.doc_date, amount: num(alloc[d.doc_id]) }))
    : posted
  const sp = kind === 'SP'
  const ledgerEffect = sp
    ? (header.is_refund ? `${party?.name ?? 'The supplier'} is credited (they owe you less)` : `${party?.name ?? 'The supplier'} is debited (you owe them less)`)
    : (header.is_refund ? `${party?.name ?? 'The customer'} is debited (refund paid to them)` : `${party?.name ?? 'The customer'} is credited (they owe you less)`)

  return (
    <div>
      <div className="no-print">
        <PageHeader
          title={isNew ? `New ${c.title.toLowerCase()}` : `${c.title} ${loaded?.doc_no ?? ''}`}
          description={isNew ? `Allocate against open ${c.docLabel === 'GRN' ? 'GRNs' : 'invoices'}, or leave the rest on account.` : undefined}
          actions={
            <>
              <Button variant="outline" asChild><Link to={c.base}><ArrowLeft className="h-4 w-4" /> {sp ? 'Payments' : 'Receipts'}</Link></Button>
              {!isNew && can(c.iface, 'print') && <Button variant="outline" onClick={() => window.print()}><Printer className="h-4 w-4" /> Print voucher</Button>}
              {!isNew && status === 'draft' && can(c.iface, 'delete') && (
                <Button variant="outline" disabled={busy} onClick={() => setConfirm('cancel')}><Ban className="h-4 w-4" /> Cancel draft</Button>
              )}
              {editable && <Button variant="outline" disabled={busy} onClick={onSave}><Save className="h-4 w-4" /> Save draft</Button>}
              {editable && can(c.iface, 'post') && <Button disabled={busy} onClick={() => { const p = validate(); if (p) toast.error(p); else setConfirm('post') }}><CheckCircle2 className="h-4 w-4" /> Post</Button>}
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
                <Input id="doc_date" type="date" value={header.doc_date} disabled={!editable} onChange={(e) => setH({ doc_date: e.target.value })} />
              </div>
              <div className="space-y-1 sm:col-span-2">
                <Label htmlFor="party">{sp ? 'Supplier' : 'Customer'}</Label>
                <NativeSelect id="party" value={header.party_id} disabled={!editable} onChange={(e) => { setH({ party_id: e.target.value }); setAlloc({}) }}>
                  <option value="">Select {c.party}…</option>
                  {parties?.filter((p) => p.is_active || p.id === header.party_id).map((p) => <option key={p.id} value={p.id}>{p.code} · {p.name}</option>)}
                </NativeSelect>
              </div>
              <div className="space-y-1">
                <Label htmlFor="method">Method</Label>
                <NativeSelect id="method" value={header.method} disabled={!editable} onChange={(e) => setH({ method: e.target.value as Header['method'] })}>
                  {Object.entries(METHODS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </NativeSelect>
              </div>
              {header.method !== 'cash' && (
                <div className="space-y-1">
                  <Label htmlFor="bank_name">Bank</Label>
                  <Input id="bank_name" value={header.bank_name} disabled={!editable} onChange={(e) => setH({ bank_name: e.target.value })} />
                </div>
              )}
              {header.method === 'cheque' && (
                <>
                  <div className="space-y-1">
                    <Label htmlFor="cheque_no">Cheque no.</Label>
                    <Input id="cheque_no" value={header.cheque_no} disabled={!editable} onChange={(e) => setH({ cheque_no: e.target.value })} />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="cheque_date">Cheque date</Label>
                    <Input id="cheque_date" type="date" value={header.cheque_date} disabled={!editable} onChange={(e) => setH({ cheque_date: e.target.value })} />
                  </div>
                </>
              )}
              <div className="space-y-1">
                <Label htmlFor="reference">Reference</Label>
                <Input id="reference" value={header.reference} disabled={!editable} onChange={(e) => setH({ reference: e.target.value })} />
              </div>
              <div className="space-y-1">
                <Label htmlFor="amount">Amount</Label>
                <Input id="amount" inputMode="decimal" className="text-right font-semibold" value={header.amount} disabled={!editable} onChange={(e) => setH({ amount: e.target.value })} />
              </div>
              <label className="flex items-center gap-2 text-sm sm:col-span-3">
                <Checkbox checked={header.is_refund} disabled={!editable} onCheckedChange={(v) => { setH({ is_refund: v === true }); if (v === true) setAlloc({}) }} aria-label="Refund" />
                <span>{c.refundText}</span>
              </label>
              <div className="space-y-1 sm:col-span-3">
                <Label htmlFor="remarks">Remarks</Label>
                <Input id="remarks" value={header.remarks} disabled={!editable} onChange={(e) => setH({ remarks: e.target.value })} />
              </div>
            </CardContent>
          </Card>
          {sp ? <SupplierPanel supplierId={header.party_id} currency={currency} /> : <CustomerPanel customer={customer} currency={currency} unpaid={0} />}
        </div>

        {!header.is_refund && (
          <Card className="mt-4">
            <CardHeader className="flex-row items-center justify-between pb-2">
              <CardTitle>{status === 'draft' ? `Open ${c.docLabel === 'GRN' ? 'GRNs' : 'invoices'}` : 'Allocated to'}</CardTitle>
              {editable && Boolean(open.data?.length) && <Button size="sm" variant="outline" onClick={onAuto} disabled={!(amount > 0)}><Wand2 className="h-4 w-4" /> Allocate oldest first</Button>}
            </CardHeader>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[40rem] text-sm">
                <thead className="border-y border-slate-200 bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
                  <tr>
                    <th className="px-3 py-2">{c.docLabel}</th>
                    <th className="px-3 py-2">Date</th>
                    {status === 'draft' && <th className="px-3 py-2">Due</th>}
                    {status === 'draft' && <th className="px-3 py-2 text-right">Total</th>}
                    {status === 'draft' && <th className="px-3 py-2 text-right">Open</th>}
                    <th className="w-36 px-3 py-2 text-right">Allocate</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {status === 'draft' && !header.party_id && <tr><td colSpan={6} className="px-3 py-4 text-center text-slate-400">Pick a {c.party} to see open documents.</td></tr>}
                  {status === 'draft' && header.party_id && open.data?.length === 0 && <tr><td colSpan={6} className="px-3 py-4 text-center text-slate-400">Nothing open. The whole amount goes on account.</td></tr>}
                  {status === 'draft' && open.data?.map((d) => {
                    const overdue = d.due_date < header.doc_date
                    return (
                      <tr key={d.doc_id} data-testid="open-doc">
                        <td className="px-3 py-1.5 font-mono text-xs"><Link className="text-accent" to={`${c.docPath}/${d.doc_id}`}>{d.doc_no}</Link></td>
                        <td className="px-3 py-1.5">{formatDate(d.doc_date)}</td>
                        <td className={`px-3 py-1.5 ${overdue ? 'text-danger' : ''}`}>{formatDate(d.due_date)}{overdue && ' (overdue)'}</td>
                        <td className="px-3 py-1.5 text-right tabular-nums">{d.net_amount.toFixed(2)}</td>
                        <td className="px-3 py-1.5 text-right tabular-nums font-medium">{d.outstanding.toFixed(2)}</td>
                        <td className="px-3 py-1.5 text-right">
                          {editable
                            ? <Input aria-label={`Allocate to ${d.doc_no}`} inputMode="decimal" className="h-8 text-right" value={alloc[d.doc_id] ?? ''} onChange={(e) => setA(d.doc_id, e.target.value)} />
                            : num(alloc[d.doc_id] ?? '').toFixed(2)}
                        </td>
                      </tr>
                    )
                  })}
                  {status !== 'draft' && posted.length === 0 && <tr><td colSpan={3} className="px-3 py-4 text-center text-slate-400">Not allocated; all on account.</td></tr>}
                  {status !== 'draft' && posted.map((p) => (
                    <tr key={p.doc_id}>
                      <td className="px-3 py-1.5 font-mono text-xs"><Link className="text-accent" to={`${c.docPath}/${p.doc_id}`}>{p.doc_no}</Link></td>
                      <td className="px-3 py-1.5">{formatDate(p.doc_date)}</td>
                      <td className="px-3 py-1.5 text-right tabular-nums">{p.amount.toFixed(2)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <dl className="ml-auto w-full max-w-xs space-y-1 border-t border-slate-100 p-4 text-sm" data-testid="alloc-totals">
              <div className="flex justify-between"><dt className="text-slate-500">Amount</dt><dd className="tabular-nums">{formatAmount(amount, currency)}</dd></div>
              <div className="flex justify-between"><dt className="text-slate-500">Allocated</dt><dd className="tabular-nums">{formatAmount(allocated, currency)}</dd></div>
              <div className={`flex justify-between border-t border-slate-200 pt-1 font-semibold ${onAccount < 0 ? 'text-danger' : ''}`}><dt>On account</dt><dd className="tabular-nums" data-testid="on-account">{formatAmount(onAccount, currency)}</dd></div>
            </dl>
          </Card>
        )}
      </div>

      <PrintDoc
        title={header.is_refund ? (sp ? 'Refund Receipt' : 'Refund Voucher') : sp ? 'Payment Voucher' : 'Receipt Voucher'}
        docNo={loaded?.doc_no ?? null}
        status={status}
        fields={[
          ['Date', formatDate(header.doc_date)], [sp ? 'Paid to' : 'Received from', party ? `${party.code} · ${party.name}` : ''],
          ['Method', METHODS[header.method]], ['Amount', formatAmount(amount, currency)],
          ...(header.method !== 'cash' ? [['Bank', header.bank_name] as [string, string]] : []),
          ...(header.method === 'cheque' ? [['Cheque', `${header.cheque_no} ${formatDate(header.cheque_date)}`] as [string, string]] : []),
          ...(header.reference ? [['Reference', header.reference] as [string, string]] : []),
        ]}
        columns={[{ header: c.docLabel }, { header: 'Date' }, { header: 'Allocated', align: 'right' }]}
        rows={rowsForPrint.map((r) => [r.doc_no, formatDate(r.doc_date), r.amount.toFixed(2)])}
        totals={[['Allocated', formatAmount(allocated, currency)], ['On account', formatAmount(onAccount, currency)], ['Total', formatAmount(amount, currency)]]}
        notes={header.remarks}
        signatures={sp ? ['Prepared by', 'Approved by', 'Received by (supplier)'] : ['Received by', 'Checked by', 'Customer']}
      />

      {confirm && (
        <Dialog open onOpenChange={(o) => !o && setConfirm(null)}>
          <DialogContent className="max-w-sm">
            <DialogTitle>{confirm === 'post' ? `Post this ${c.noun}?` : 'Cancel this draft?'}</DialogTitle>
            <p className="text-sm text-slate-600">
              {confirm === 'post'
                ? `${formatAmount(amount, currency)} by ${METHODS[header.method].toLowerCase()}. ${ledgerEffect}.${!header.is_refund && onAccount > 0 ? ` ${formatAmount(onAccount, currency)} stays on account.` : ''} A posted voucher cannot be edited.`
                : 'The draft keeps its number but is marked cancelled and can no longer be edited or posted.'}
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <Button variant="outline" onClick={() => setConfirm(null)}>Back</Button>
              {confirm === 'post' ? <Button onClick={onPost}>Post {c.noun}</Button> : <Button variant="destructive" onClick={onCancelDoc}>Cancel draft</Button>}
            </div>
          </DialogContent>
        </Dialog>
      )}
    </div>
  )
}

export const SupplierPaymentFormPage = () => <MoneyDocFormPage kind="SP" />
export const CustomerReceiptFormPage = () => <MoneyDocFormPage kind="CR" />
