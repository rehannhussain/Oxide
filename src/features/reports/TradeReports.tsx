import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import { unwrap } from '@/lib/api'
import { useAuth } from '@/features/auth/AuthProvider'
import { NativeSelect } from '@/components/ui/select'
import { formatAmount } from '@/lib/utils'
import { useSuppliers } from '@/features/purchase/lookups'
import { useCustomers } from '@/features/sales/lookups'
import { GodownFilter, ReportPage, useDateRange, type RCol } from './ReportPage'
import { SummaryStrip } from './StockReports'

type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const n = (v: unknown) => (v == null ? null : Number(v))

// ---------------------------------------------------------------- registers (posted documents)
interface RegisterCfg {
  iface: string; title: string; description: string; table: string; path: string; party: 'supplier' | 'customer'
  select: string; extra: RCol<Row>[]
}
const REGISTERS: Record<string, RegisterCfg> = {
  grn: {
    iface: 'rpt_grn_register', title: 'GRN Register', description: 'Posted goods receipts for the period.', table: 'grn_header', path: '/txn/grn', party: 'supplier',
    select: 'id, doc_no, doc_date, supplier_id, godown_id, supplier_invoice_no, gross_amount, discount_amount, tax_amount, freight_amount, net_amount, party:suppliers!grn_header_supplier_id_shop_id_fkey(code, name), godowns!grn_header_godown_id_shop_id_fkey(code)',
    extra: [
      { header: 'Supplier inv.', value: (r) => r.supplier_invoice_no },
      { header: 'Gross', value: (r) => n(r.gross_amount), fmt: 'money', total: true },
      { header: 'Discount', value: (r) => n(r.discount_amount), fmt: 'money', total: true },
      { header: 'Tax', value: (r) => n(r.tax_amount), fmt: 'money', total: true },
      { header: 'Freight', value: (r) => n(r.freight_amount), fmt: 'money', total: true },
      { header: 'Net', value: (r) => n(r.net_amount), fmt: 'money', total: true },
    ],
  },
  pr: {
    iface: 'rpt_purchase_returns', title: 'Purchase Return Register', description: 'Posted returns to suppliers for the period.', table: 'purchase_return_header', path: '/txn/purchase-returns', party: 'supplier',
    select: 'id, doc_no, doc_date, supplier_id, godown_id, reason, tax_amount, net_amount, party:suppliers!purchase_return_header_supplier_id_shop_id_fkey(code, name), godowns!purchase_return_header_godown_id_shop_id_fkey(code), grn:grn_header!purchase_return_header_grn_id_shop_id_fkey(doc_no)',
    extra: [
      { header: 'GRN', value: (r) => r.grn?.doc_no, fmt: 'code' },
      { header: 'Reason', value: (r) => r.reason },
      { header: 'Tax', value: (r) => n(r.tax_amount), fmt: 'money', total: true },
      { header: 'Net', value: (r) => n(r.net_amount), fmt: 'money', total: true },
    ],
  },
  si: {
    iface: 'rpt_invoice_register', title: 'Invoice Register', description: 'Posted sales invoices for the period.', table: 'sales_invoice_header', path: '/txn/sales-invoices', party: 'customer',
    select: 'id, doc_no, doc_date, customer_id, godown_id, payment_type, walkin_name, gross_amount, discount_amount, tax_amount, net_amount, amount_received, balance_amount, party:customers!sales_invoice_header_customer_id_shop_id_fkey(code, name), godowns!sales_invoice_header_godown_id_shop_id_fkey(code)',
    extra: [
      { header: 'Type', value: (r) => (r.payment_type === 'cash' ? 'Cash' : 'Credit') },
      { header: 'Gross', value: (r) => n(r.gross_amount), fmt: 'money', total: true },
      { header: 'Discount', value: (r) => n(r.discount_amount), fmt: 'money', total: true },
      { header: 'Tax', value: (r) => n(r.tax_amount), fmt: 'money', total: true },
      { header: 'Net', value: (r) => n(r.net_amount), fmt: 'money', total: true },
      { header: 'Received', value: (r) => n(r.amount_received), fmt: 'money', total: true },
      { header: 'On credit', value: (r) => n(r.balance_amount), fmt: 'money', total: true },
    ],
  },
  sr: {
    iface: 'rpt_sales_returns', title: 'Sales Return Register', description: 'Posted returns from customers for the period.', table: 'sales_return_header', path: '/txn/sales-returns', party: 'customer',
    select: 'id, doc_no, doc_date, customer_id, godown_id, reason, tax_amount, net_amount, party:customers!sales_return_header_customer_id_shop_id_fkey(code, name), godowns!sales_return_header_godown_id_shop_id_fkey(code), inv:sales_invoice_header!sales_return_header_invoice_id_shop_id_fkey(doc_no)',
    extra: [
      { header: 'Invoice', value: (r) => r.inv?.doc_no, fmt: 'code' },
      { header: 'Reason', value: (r) => r.reason },
      { header: 'Tax', value: (r) => n(r.tax_amount), fmt: 'money', total: true },
      { header: 'Net', value: (r) => n(r.net_amount), fmt: 'money', total: true },
    ],
  },
}

export function RegisterReport({ kind }: { kind: keyof typeof REGISTERS }) {
  const c = REGISTERS[kind]
  const { shop } = useAuth()
  const range = useDateRange()
  const [godown, setGodown] = useState('')
  const [party, setParty] = useState('')
  const suppliers = useSuppliers()
  const customers = useCustomers()
  const parties = (c.party === 'supplier' ? suppliers.data : customers.data) as { id: string; code: string; name: string }[] | undefined
  const q = useQuery({
    queryKey: ['register', kind, shop?.id, range.from, range.to, godown, party],
    enabled: Boolean(shop),
    queryFn: async () => {
      let qb = supabase.from(c.table).select(c.select).eq('shop_id', shop!.id).eq('status', 'posted').gte('doc_date', range.from).lte('doc_date', range.to)
      if (godown) qb = qb.eq('godown_id', godown)
      if (party) qb = qb.eq(c.party === 'supplier' ? 'supplier_id' : 'customer_id', party)
      return unwrap(await qb.order('doc_date').order('doc_no').limit(10000)) as unknown as Row[]
    },
  })
  const cols: RCol<Row>[] = [
    { header: 'Date', value: (r) => r.doc_date, fmt: 'date' },
    { header: 'Doc no.', value: (r) => r.doc_no, fmt: 'code', link: (r) => `${c.path}/${r.id}` },
    { header: c.party === 'supplier' ? 'Supplier' : 'Customer', value: (r) => (r.walkin_name ? `${r.party?.name} (${r.walkin_name})` : r.party?.name) },
    { header: 'Godown', value: (r) => r.godowns?.code },
    ...c.extra,
  ]
  return (
    <ReportPage iface={c.iface} title={c.title} description={c.description} subtitle={range.label}
      filters={<>{range.controls}<GodownFilter value={godown} onChange={setGodown} />
        <NativeSelect value={party} onChange={(e) => setParty(e.target.value)} className="w-48" aria-label={c.party === 'supplier' ? 'Supplier' : 'Customer'}>
          <option value="">All {c.party}s</option>
          {parties?.map((p) => <option key={p.id} value={p.id}>{p.code} · {p.name}</option>)}
        </NativeSelect></>}
      columns={cols} rows={q.data} isLoading={q.isLoading} error={q.error}
      searchText={(r) => `${r.doc_no} ${r.party?.name ?? ''} ${r.supplier_invoice_no ?? ''} ${r.reason ?? ''} ${r.walkin_name ?? ''}`} rowKey={(r) => r.id} />
  )
}
export const GrnRegister = () => <RegisterReport kind="grn" />
export const PurchaseReturnRegister = () => <RegisterReport kind="pr" />
export const InvoiceRegister = () => <RegisterReport kind="si" />
export const SalesReturnRegister = () => <RegisterReport kind="sr" />

// ---------------------------------------------------------------- purchase analysis
export function PurchaseAnalysisReport() {
  const range = useDateRange()
  const [group, setGroup] = useState('supplier')
  const q = useQuery({
    queryKey: ['rpt_purchase_analysis', group, range.from, range.to],
    queryFn: async () => unwrap(await supabase.rpc('rpt_purchase_analysis', { p_from: range.from, p_to: range.to, p_group: group })) as Row[],
  })
  const label = group === 'supplier' ? 'Supplier' : group === 'item' ? 'Item' : 'Category'
  const cols: RCol<Row>[] = [
    ...(group !== 'category' ? [{ header: 'Code', value: (r: Row) => r.key_code, fmt: 'code' as const }] : []),
    { header: label, value: (r) => r.key_name },
    ...(group === 'supplier' ? [{ header: 'GRNs', value: (r: Row) => n(r.docs), fmt: 'int' as const, total: true }] : []),
    { header: 'Qty', value: (r) => n(r.qty), fmt: 'qty', total: true },
    { header: 'Gross', value: (r) => n(r.gross), fmt: 'money', total: true },
    { header: 'Discount', value: (r) => n(r.discount), fmt: 'money', total: true },
    { header: 'Tax', value: (r) => n(r.tax), fmt: 'money', total: true },
    { header: 'Purchases', value: (r) => n(r.purchases), fmt: 'money', total: true },
    { header: 'Returns', value: (r) => n(r.returns), fmt: 'money', total: true },
    { header: 'Net', value: (r) => n(r.net), fmt: 'money', total: true },
  ]
  return (
    <ReportPage iface="rpt_purchase_analysis" title="Purchase Analysis" description="Posted purchases less returns, by supplier, item or category. Amounts are before freight." subtitle={`${label}-wise, ${range.label}`}
      filters={<><NativeSelect value={group} onChange={(e) => setGroup(e.target.value)} className="w-40" aria-label="Group by">
        <option value="supplier">By supplier</option><option value="item">By item</option><option value="category">By category</option>
      </NativeSelect>{range.controls}</>}
      columns={cols} rows={q.data} isLoading={q.isLoading} error={q.error}
      searchText={(r) => `${r.key_code} ${r.key_name}`} rowKey={(r, i) => `${r.key_id ?? 'none'}-${i}`} />
  )
}

// ---------------------------------------------------------------- sales analysis & gross profit
const GROUPS = { customer: 'Customer', item: 'Item', category: 'Category', day: 'Day', invoice: 'Invoice' } as const
export function SalesAnalysisReport({ profit = false }: { profit?: boolean }) {
  const { settings } = useAuth()
  const range = useDateRange()
  const [group, setGroup] = useState<keyof typeof GROUPS>(profit ? 'item' : 'customer')
  const iface = profit ? 'rpt_gross_profit' : 'rpt_sales_analysis'
  const q = useQuery({
    queryKey: [iface, group, range.from, range.to],
    queryFn: async () => unwrap(await supabase.rpc('rpt_sales_analysis', { p_from: range.from, p_to: range.to, p_group: group, p_report: iface })) as Row[],
  })
  const keyCols: RCol<Row>[] = group === 'day'
    ? [{ header: 'Date', value: (r) => r.key_date, fmt: 'date' }]
    : group === 'invoice'
      ? [{ header: 'Date', value: (r) => r.key_date, fmt: 'date' }, { header: 'Invoice', value: (r) => r.key_code, fmt: 'code', link: (r) => `/txn/sales-invoices/${r.key_id}` }, { header: 'Customer', value: (r) => r.key_name }]
      : [...(group !== 'category' ? [{ header: 'Code', value: (r: Row) => r.key_code, fmt: 'code' as const }] : []), { header: GROUPS[group], value: (r: Row) => r.key_name }]
  const cols: RCol<Row>[] = profit ? [
    ...keyCols,
    { header: 'Qty', value: (r) => n(r.qty), fmt: 'qty', total: true },
    { header: 'Revenue', value: (r) => n(r.revenue), fmt: 'money', total: true },
    { header: 'Cost', value: (r) => n(r.cost), fmt: 'money', total: true },
    { header: 'Gross profit', value: (r) => n(r.profit), fmt: 'money', total: true, className: (r) => (Number(r.profit) < 0 ? 'text-danger' : '') },
    { header: 'Margin', value: (r) => n(r.margin_pct), fmt: 'pct', className: (r) => (Number(r.margin_pct) < 0 ? 'text-danger' : '') },
  ] : [
    ...keyCols,
    ...(group === 'customer' || group === 'item' || group === 'category' ? [{ header: 'Invoices', value: (r: Row) => n(r.docs), fmt: 'int' as const }] : []),
    { header: 'Qty', value: (r) => n(r.qty), fmt: 'qty', total: true },
    { header: 'Gross', value: (r) => n(r.gross), fmt: 'money', total: true },
    { header: 'Discount', value: (r) => n(r.discount), fmt: 'money', total: true },
    { header: 'Tax', value: (r) => n(r.tax), fmt: 'money', total: true },
    { header: 'Sales', value: (r) => n(r.sales), fmt: 'money', total: true },
    { header: 'Returns', value: (r) => n(r.returns), fmt: 'money', total: true },
    { header: 'Net sales', value: (r) => n(r.net), fmt: 'money', total: true },
  ]
  const rev = (q.data ?? []).reduce((s, r) => s + Number(r.revenue ?? 0), 0)
  const cost = (q.data ?? []).reduce((s, r) => s + Number(r.cost ?? 0), 0)
  const cur = settings?.currency ?? 'PKR'
  return (
    <ReportPage iface={iface} title={profit ? 'Gross Profit' : 'Sales Analysis'}
      description={profit
        ? 'Revenue (after discount, before tax) less cost of goods at moving average cost when sold. Returns reduce both.'
        : 'Posted sales less returns, by customer, item, category, day or invoice.'}
      subtitle={`${GROUPS[group]}-wise, ${range.label}`}
      before={profit && q.data ? <SummaryStrip items={[['Revenue', formatAmount(rev, cur)], ['Cost', formatAmount(cost, cur)], ['Gross profit', formatAmount(rev - cost, cur)], ['Margin', rev ? `${(((rev - cost) * 100) / rev).toFixed(2)}%` : '–']]} /> : null}
      filters={<><NativeSelect value={group} onChange={(e) => setGroup(e.target.value as keyof typeof GROUPS)} className="w-40" aria-label="Group by">
        {Object.entries(GROUPS).map(([k, v]) => <option key={k} value={k}>By {v.toLowerCase()}</option>)}
      </NativeSelect>{range.controls}</>}
      columns={cols} rows={q.data} isLoading={q.isLoading} error={q.error}
      searchText={(r) => `${r.key_code} ${r.key_name}`} rowKey={(r, i) => `${r.key_id ?? r.key_date ?? 'none'}-${i}`} />
  )
}
export const GrossProfitReport = () => <SalesAnalysisReport profit key="gp" />
export const SalesAnalysisPage = () => <SalesAnalysisReport key="sa" />

// ---------------------------------------------------------------- daily sales / cash book
export function DailySalesReport() {
  const range = useDateRange()
  const [hideEmpty, setHideEmpty] = useState('1')
  const q = useQuery({
    queryKey: ['rpt_daily_sales', range.from, range.to],
    queryFn: async () => unwrap(await supabase.rpc('rpt_daily_sales', { p_from: range.from, p_to: range.to })) as Row[],
  })
  const rows = q.data?.filter((r) => hideEmpty !== '1' || Number(r.invoices) > 0 || Number(r.cash_in) !== 0 || Number(r.cash_out) !== 0
    || Number(r.receipts_bank) !== 0 || Number(r.payments_bank) !== 0 || Number(r.sales_returns) !== 0)
  const cols: RCol<Row>[] = [
    { header: 'Date', value: (r) => r.day, fmt: 'date' },
    { header: 'Invoices', value: (r) => n(r.invoices), fmt: 'int', total: true },
    { header: 'Cash sales', value: (r) => n(r.cash_sales), fmt: 'money', total: true },
    { header: 'Credit sales', value: (r) => n(r.credit_sales), fmt: 'money', total: true },
    { header: 'Returns', value: (r) => n(r.sales_returns), fmt: 'money', total: true },
    { header: 'Cash received', value: (r) => Number(r.received_on_invoices) + Number(r.receipts_cash), fmt: 'money', total: true },
    { header: 'Bank/cheque in', value: (r) => n(r.receipts_bank), fmt: 'money', total: true },
    { header: 'Cash paid', value: (r) => n(r.payments_cash), fmt: 'money', total: true },
    { header: 'Bank/cheque out', value: (r) => n(r.payments_bank), fmt: 'money', total: true },
    { header: 'Cash in', value: (r) => n(r.cash_in), fmt: 'money', total: true },
    { header: 'Cash out', value: (r) => n(r.cash_out), fmt: 'money', total: true },
    { header: 'Net cash', value: (r) => n(r.net_cash), fmt: 'money', total: true, className: (r) => (Number(r.net_cash) < 0 ? 'text-danger font-medium' : 'font-medium') },
  ]
  return (
    <ReportPage iface="rpt_daily_sales" title="Daily Sales / Cash Book"
      description="Per day: cash and credit sales, returns, money in and out. Cash in = cash sales + cash received on invoices and receipts + cash refunds from suppliers. Cash out = cash payments + cash refunds to customers. Cheques and bank transfers are shown separately."
      subtitle={range.label}
      filters={<>{range.controls}<NativeSelect value={hideEmpty} onChange={(e) => setHideEmpty(e.target.value)} className="w-40" aria-label="Days"><option value="1">Days with activity</option><option value="0">Every day</option></NativeSelect></>}
      columns={cols} rows={rows} isLoading={q.isLoading} error={q.error} searchText={(r) => String(r.day)} rowKey={(r) => String(r.day)} />
  )
}
