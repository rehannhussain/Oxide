import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link, useSearchParams } from 'react-router-dom'
import { supabase } from '@/lib/supabase'
import { unwrap } from '@/lib/api'
import { useAuth } from '@/features/auth/AuthProvider'
import { PageHeader } from '@/components/layout/AppShell'
import { ListToolbar } from '@/components/ListToolbar'
import { Card } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { NativeSelect } from '@/components/ui/select'
import { Table, TBody, TD, TH, THead, TR } from '@/components/ui/table'
import { exportExcel, exportPdf, type ExportColumn } from '@/lib/export'
import { formatAmount, formatDate } from '@/lib/utils'
import { useSuppliers } from '@/features/purchase/lookups'
import { useCustomers } from '@/features/sales/lookups'

type PartyType = 'supplier' | 'customer'
const DOC_PATHS: Record<string, string> = {
  GRN: '/txn/grn', PR: '/txn/purchase-returns', SP: '/txn/supplier-payments',
  SI: '/txn/sales-invoices', SR: '/txn/sales-returns', CR: '/txn/customer-receipts',
}
const DOC_NAMES: Record<string, string> = {
  OPEN: 'Opening', GRN: 'GRN', PR: 'Purchase return', SP: 'Payment', SI: 'Sales invoice', SR: 'Sales return', CR: 'Receipt',
}
const fmt = (n: number | null) => (n == null ? '' : Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }))
/** Dr/Cr label for a signed balance (Dr positive). */
export const drCr = (n: number) => (n === 0 ? '0.00' : `${fmt(Math.abs(n))} ${n > 0 ? 'Dr' : 'Cr'}`)

const isoToday = () => new Date().toISOString().slice(0, 10)
const yearStart = () => `${new Date().getFullYear()}-01-01`

function useParties(type: PartyType) {
  const s = useSuppliers()
  const c = useCustomers()
  return type === 'supplier' ? s.data : c.data?.filter((x) => x.customer_type !== 'walk_in')
}

interface LedgerRow { seq: number; doc_date: string; doc_type: string; doc_id: string | null; doc_no: string | null; narration: string | null; debit: number | null; credit: number | null; balance: number }

export function PartyLedgerPage({ type }: { type: PartyType }) {
  const { shop, can, settings } = useAuth()
  const currency = settings?.currency ?? 'PKR'
  const iface = type === 'supplier' ? 'rpt_supplier_ledger' : 'rpt_customer_ledger'
  const title = type === 'supplier' ? 'Supplier Ledger' : 'Customer Ledger'
  const [params, setParams] = useSearchParams()
  const party = params.get('party') ?? ''
  const [from, setFrom] = useState(params.get('from') ?? yearStart())
  const [to, setTo] = useState(params.get('to') ?? isoToday())
  const [search, setSearch] = useState('')
  const parties = useParties(type)

  const { data, isLoading, error } = useQuery({
    queryKey: ['party_ledger_report', type, party, from, to],
    enabled: Boolean(party && from && to),
    queryFn: async () => (unwrap(await supabase.rpc('party_ledger_report', { p_party_type: type, p_party_id: party, p_from: from, p_to: to })) as LedgerRow[])
      .map((r) => ({ ...r, debit: r.debit == null ? null : Number(r.debit), credit: r.credit == null ? null : Number(r.credit), balance: Number(r.balance) })),
  })
  const rows = useMemo(() => {
    const term = search.trim().toLowerCase()
    return (data ?? []).filter((r) => !term || r.doc_type === 'OPEN' || (r.doc_no ?? '').toLowerCase().includes(term) || (r.narration ?? '').toLowerCase().includes(term))
  }, [data, search])
  const totals = (data ?? []).reduce((a, r) => ({ dr: a.dr + (r.debit ?? 0), cr: a.cr + (r.credit ?? 0) }), { dr: 0, cr: 0 })
  const opening = data?.[0]?.balance ?? 0
  const closing = data?.length ? data[data.length - 1].balance : 0
  const p = parties?.find((x) => x.id === party)

  const cols: ExportColumn<LedgerRow>[] = [
    { header: 'Date', value: (r) => formatDate(r.doc_date) },
    { header: 'Type', value: (r) => DOC_NAMES[r.doc_type] ?? r.doc_type },
    { header: 'Doc no.', value: (r) => r.doc_no },
    { header: 'Narration', value: (r) => r.narration },
    { header: 'Debit', value: (r) => r.debit ?? '' },
    { header: 'Credit', value: (r) => r.credit ?? '' },
    { header: 'Balance', value: (r) => drCr(r.balance) },
  ]
  const exportTitle = `${title} - ${p?.name ?? ''} (${formatDate(from)} to ${formatDate(to)})`
  if (!shop) return null

  return (
    <div>
      <PageHeader title={title} description="Opening balance, every posted document and the running balance (Dr = owed to you, Cr = you owe)." />
      <div className="print-only mb-2 text-sm font-semibold">{shop.name} · {exportTitle}</div>
      <Card>
        <div className="p-3 pb-0">
          <ListToolbar
            search={search}
            onSearch={setSearch}
            placeholder="Doc no. or narration"
            filters={
              <>
                <NativeSelect value={party} aria-label={type === 'supplier' ? 'Supplier' : 'Customer'} className="w-56"
                  onChange={(e) => setParams((sp) => { const n = new URLSearchParams(sp); n.set('party', e.target.value); return n }, { replace: true })}>
                  <option value="">Select {type}…</option>
                  {parties?.map((x) => <option key={x.id} value={x.id}>{x.code} · {x.name}</option>)}
                </NativeSelect>
                <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="w-38" aria-label="From date" />
                <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="w-38" aria-label="To date" />
              </>
            }
            canExport={can(iface, 'export') && Boolean(data)}
            canPrint={can(iface, 'print')}
            onExcel={() => exportExcel({ title, columns: cols, rows, fileName: `${type}-ledger` })}
            onPdf={() => exportPdf({ title: exportTitle, shopName: shop.name, columns: cols, rows, fileName: `${type}-ledger` })}
          />
        </div>
        {!party && <p className="p-6 text-center text-sm text-slate-400">Pick a {type} to see the ledger.</p>}
        {party && (
          <>
            <div className="flex flex-wrap gap-6 px-4 py-3 text-sm">
              <span><span className="text-slate-500">Opening</span> <b className="tabular-nums">{drCr(opening)}</b></span>
              <span><span className="text-slate-500">Debit</span> <b className="tabular-nums">{fmt(totals.dr)}</b></span>
              <span><span className="text-slate-500">Credit</span> <b className="tabular-nums">{fmt(totals.cr)}</b></span>
              <span><span className="text-slate-500">Closing</span> <b className="tabular-nums" data-testid="ledger-closing">{drCr(closing)}</b></span>
              {type === 'supplier' && closing < 0 && <span className="text-slate-500">You owe {formatAmount(-closing, currency)}</span>}
              {type === 'customer' && closing > 0 && <span className="text-slate-500">Receivable {formatAmount(closing, currency)}</span>}
            </div>
            <Table>
              <THead>
                <tr><TH>Date</TH><TH>Type</TH><TH>Doc no.</TH><TH>Narration</TH><TH className="text-right">Debit</TH><TH className="text-right">Credit</TH><TH className="text-right">Balance</TH></tr>
              </THead>
              <TBody>
                {isLoading && <TR><TD colSpan={7} className="py-6 text-center text-slate-400">Loading…</TD></TR>}
                {error && <TR><TD colSpan={7} className="py-6 text-center text-danger">{(error as Error).message}</TD></TR>}
                {rows.map((r) => (
                  <TR key={`${r.seq}-${r.doc_type}`} data-testid="ledger-row" className={r.doc_type === 'OPEN' ? 'bg-slate-50 font-medium' : ''}>
                    <TD className="whitespace-nowrap">{formatDate(r.doc_date)}</TD>
                    <TD>{DOC_NAMES[r.doc_type] ?? r.doc_type}</TD>
                    <TD className="whitespace-nowrap font-mono text-xs">
                      {r.doc_id && DOC_PATHS[r.doc_type] ? <Link className="text-accent" to={`${DOC_PATHS[r.doc_type]}/${r.doc_id}`}>{r.doc_no}</Link> : r.doc_no}
                    </TD>
                    <TD className="text-slate-600">{r.narration}</TD>
                    <TD className="text-right tabular-nums">{r.debit ? fmt(r.debit) : ''}</TD>
                    <TD className="text-right tabular-nums">{r.credit ? fmt(r.credit) : ''}</TD>
                    <TD className="whitespace-nowrap text-right tabular-nums">{drCr(r.balance)}</TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          </>
        )}
      </Card>
    </div>
  )
}

interface AgingRow {
  party_id: string; party_code: string; party_name: string; terms_days: number; balance: number
  d0_30: number; d31_60: number; d61_90: number; d90_plus: number; overdue: number; due_7_days: number
}
const BUCKETS = [['d0_30', '0–30'], ['d31_60', '31–60'], ['d61_90', '61–90'], ['d90_plus', '90+']] as const

export function AgingPage({ type }: { type: PartyType }) {
  const { shop, can, settings } = useAuth()
  const currency = settings?.currency ?? 'PKR'
  const iface = type === 'supplier' ? 'rpt_payables_aging' : 'rpt_receivables_aging'
  const title = type === 'supplier' ? 'Payables Aging' : 'Receivables Aging'
  const ledgerPath = type === 'supplier' ? '/reports/supplier-ledger' : '/reports/customer-ledger'
  const [asOf, setAsOf] = useState(isoToday())
  const [search, setSearch] = useState('')
  const [only, setOnly] = useState('')

  const { data, isLoading, error } = useQuery({
    queryKey: ['party_aging', type, shop?.id, asOf],
    enabled: Boolean(shop && asOf),
    queryFn: async () => (unwrap(await supabase.rpc('party_aging', { p_party_type: type, p_as_of: asOf })) as AgingRow[])
      .map((r) => ({ ...r, balance: Number(r.balance), d0_30: Number(r.d0_30), d31_60: Number(r.d31_60), d61_90: Number(r.d61_90), d90_plus: Number(r.d90_plus), overdue: Number(r.overdue), due_7_days: Number(r.due_7_days) })),
  })
  const rows = useMemo(() => {
    const term = search.trim().toLowerCase()
    return (data ?? [])
      .filter((r) => r.balance !== 0)
      .filter((r) => !term || r.party_code.toLowerCase().includes(term) || r.party_name.toLowerCase().includes(term))
      .filter((r) => !only || (only === 'overdue' ? r.overdue > 0 : only === 'due7' ? r.due_7_days > 0 : r.balance < 0))
      .sort((a, b) => b.balance - a.balance)
  }, [data, search, only])
  const sum = (k: keyof AgingRow) => rows.reduce((s, r) => s + Number(r[k]), 0)

  const cols: ExportColumn<AgingRow>[] = [
    { header: 'Code', value: (r) => r.party_code },
    { header: type === 'supplier' ? 'Supplier' : 'Customer', value: (r) => r.party_name },
    { header: 'Terms (days)', value: (r) => r.terms_days },
    ...BUCKETS.map(([k, label]) => ({ header: label, value: (r: AgingRow) => r[k] })),
    { header: 'Balance', value: (r) => r.balance },
    { header: 'Overdue', value: (r) => r.overdue },
    { header: 'Due in 7 days', value: (r) => r.due_7_days },
  ]
  if (!shop) return null

  return (
    <div>
      <PageHeader title={title} description={`What ${type === 'supplier' ? 'you owe suppliers' : 'customers owe you'}, by age of the open documents. Overdue uses each party's payment terms. Unallocated payments clear the oldest documents first.`} />
      <div className="print-only mb-2 text-sm font-semibold">{shop.name} · {title} as of {formatDate(asOf)}</div>
      <Card>
        <div className="p-3 pb-0">
          <ListToolbar
            search={search}
            onSearch={setSearch}
            placeholder="Code or name"
            filters={
              <>
                <label className="flex items-center gap-2 text-sm text-slate-600">As of <Input type="date" value={asOf} onChange={(e) => setAsOf(e.target.value)} className="w-38" aria-label="As of date" /></label>
                <NativeSelect value={only} onChange={(e) => setOnly(e.target.value)} className="w-40" aria-label="Show">
                  <option value="">All open balances</option>
                  <option value="overdue">Overdue only</option>
                  <option value="due7">Due in 7 days</option>
                  <option value="advance">Advances (negative)</option>
                </NativeSelect>
              </>
            }
            canExport={can(iface, 'export')}
            canPrint={can(iface, 'print')}
            onExcel={() => exportExcel({ title, columns: cols, rows, fileName: `${type}-aging` })}
            onPdf={() => exportPdf({ title: `${title} as of ${formatDate(asOf)}`, shopName: shop.name, columns: cols, rows, fileName: `${type}-aging` })}
          />
        </div>
        <Table>
          <THead>
            <tr>
              <TH>{type === 'supplier' ? 'Supplier' : 'Customer'}</TH><TH className="text-right">Terms</TH>
              {BUCKETS.map(([k, label]) => <TH key={k} className="text-right">{label}</TH>)}
              <TH className="text-right">Balance</TH><TH className="text-right">Overdue</TH><TH className="text-right">Due ≤ 7 days</TH>
            </tr>
          </THead>
          <TBody>
            {isLoading && <TR><TD colSpan={9} className="py-6 text-center text-slate-400">Loading…</TD></TR>}
            {error && <TR><TD colSpan={9} className="py-6 text-center text-danger">{(error as Error).message}</TD></TR>}
            {!isLoading && rows.length === 0 && <TR><TD colSpan={9} className="py-6 text-center text-slate-400">No open balances</TD></TR>}
            {rows.map((r) => (
              <TR key={r.party_id} data-testid="aging-row">
                <TD><Link className="text-accent" to={`${ledgerPath}?party=${r.party_id}&to=${asOf}`}><span className="font-mono text-xs text-slate-500">{r.party_code}</span> {r.party_name}</Link></TD>
                <TD className="text-right tabular-nums text-slate-500">{r.terms_days ? `${r.terms_days}d` : 'Cash'}</TD>
                {BUCKETS.map(([k]) => <TD key={k} className={`text-right tabular-nums ${k === 'd90_plus' && r[k] > 0 ? 'text-danger' : ''}`}>{r[k] ? fmt(r[k]) : ''}</TD>)}
                <TD className="text-right font-semibold tabular-nums">{fmt(r.balance)}</TD>
                <TD className={`text-right tabular-nums ${r.overdue > 0 ? 'font-medium text-danger' : ''}`}>{r.overdue ? fmt(r.overdue) : ''}</TD>
                <TD className="text-right tabular-nums text-amber-700">{r.due_7_days ? fmt(r.due_7_days) : ''}</TD>
              </TR>
            ))}
          </TBody>
          {rows.length > 0 && (
            <tfoot className="border-t border-slate-200 bg-slate-50 font-semibold">
              <tr>
                <td className="px-3 py-2" colSpan={2}>{rows.length} {type === 'supplier' ? 'suppliers' : 'customers'}</td>
                {BUCKETS.map(([k]) => <td key={k} className="px-3 py-2 text-right tabular-nums">{fmt(sum(k))}</td>)}
                <td className="px-3 py-2 text-right tabular-nums" data-testid="aging-total">{formatAmount(sum('balance'), currency)}</td>
                <td className="px-3 py-2 text-right tabular-nums">{fmt(sum('overdue'))}</td>
                <td className="px-3 py-2 text-right tabular-nums">{fmt(sum('due_7_days'))}</td>
              </tr>
            </tfoot>
          )}
        </Table>
      </Card>
    </div>
  )
}

export const SupplierLedgerPage = () => <PartyLedgerPage type="supplier" />
export const CustomerLedgerPage = () => <PartyLedgerPage type="customer" />
export const PayablesAgingPage = () => <AgingPage type="supplier" />
export const ReceivablesAgingPage = () => <AgingPage type="customer" />
