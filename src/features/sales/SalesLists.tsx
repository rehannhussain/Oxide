import { DocListPage, type DocListConfig } from '@/features/docs/DocListPage'
import { DocStatusBadge, type DocStatus } from '@/features/docs/DocStatusBadge'
import { Badge } from '@/components/ui/badge'
import { formatDate } from '@/lib/utils'

const money = (n: number) => Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

interface SiRow {
  id: string
  doc_no: string
  doc_date: string
  status: DocStatus
  payment_type: 'cash' | 'credit'
  net_amount: number
  balance_amount: number
  walkin_name: string | null
  credit_limit_exceeded: boolean
  customers: { code: string; name: string } | null
  godowns: { code: string } | null
}
const customerName = (r: SiRow) => (r.customers?.code?.toLowerCase() === 'walkin' && r.walkin_name ? `${r.walkin_name} (walk-in)` : r.customers?.name)

const siConfig: DocListConfig<SiRow> = {
  table: 'sales_invoice_header',
  iface: 'sales_invoice',
  title: 'Sales Invoices',
  description: 'Cash and credit sales.',
  newLabel: 'New invoice',
  basePath: '/txn/sales-invoices',
  select: 'id, doc_no, doc_date, status, payment_type, net_amount, balance_amount, walkin_name, credit_limit_exceeded, customers!sales_invoice_header_customer_id_shop_id_fkey(code, name), godowns!sales_invoice_header_godown_id_shop_id_fkey(code)',
  searchColumns: ['doc_no', 'walkin_name', 'remarks'],
  searchPlaceholder: 'Invoice no., walk-in name, remarks',
  columns: [
    { header: 'Invoice no.', sortField: 'doc_no', cell: (r) => <span className="whitespace-nowrap font-mono text-xs">{r.doc_no}</span> },
    { header: 'Date', sortField: 'doc_date', cell: (r) => <span className="whitespace-nowrap">{formatDate(r.doc_date)}</span> },
    { header: 'Customer', cell: (r) => <>{customerName(r)} {r.credit_limit_exceeded && <Badge variant="warn" className="ml-1">Over limit</Badge>}</> },
    { header: 'Godown', cell: (r) => r.godowns?.code },
    { header: 'Payment', cell: (r) => (r.payment_type === 'cash' ? 'Cash' : 'Credit') },
    { header: 'Total', sortField: 'net_amount', className: 'text-right', cell: (r) => <span className="tabular-nums">{money(r.net_amount)}</span> },
    { header: 'Balance', className: 'text-right', cell: (r) => <span className="tabular-nums">{money(r.balance_amount)}</span> },
    { header: 'Status', cell: (r) => <DocStatusBadge status={r.status} /> },
  ],
  exportColumns: [
    { header: 'Invoice no.', value: (r) => r.doc_no },
    { header: 'Date', value: (r) => formatDate(r.doc_date) },
    { header: 'Customer', value: customerName },
    { header: 'Godown', value: (r) => r.godowns?.code },
    { header: 'Payment', value: (r) => r.payment_type },
    { header: 'Total', value: (r) => Number(r.net_amount) },
    { header: 'Balance', value: (r) => Number(r.balance_amount) },
    { header: 'Status', value: (r) => r.status },
  ],
}
export const SalesInvoiceListPage = () => <DocListPage config={siConfig} />

interface SrRow {
  id: string
  doc_no: string
  doc_date: string
  status: DocStatus
  net_amount: number
  reason: string
  customers: { name: string } | null
  sales_invoice_header: { doc_no: string } | null
}
const srConfig: DocListConfig<SrRow> = {
  table: 'sales_return_header',
  iface: 'sales_return',
  title: 'Sales Returns',
  description: 'Goods taken back from customers against a posted invoice.',
  newLabel: 'New return',
  basePath: '/txn/sales-returns',
  select: 'id, doc_no, doc_date, status, net_amount, reason, customers!sales_return_header_customer_id_shop_id_fkey(name), sales_invoice_header!sales_return_header_invoice_id_shop_id_fkey(doc_no)',
  searchColumns: ['doc_no', 'reason', 'remarks'],
  searchPlaceholder: 'Return no., reason',
  columns: [
    { header: 'Return no.', sortField: 'doc_no', cell: (r) => <span className="whitespace-nowrap font-mono text-xs">{r.doc_no}</span> },
    { header: 'Date', sortField: 'doc_date', cell: (r) => <span className="whitespace-nowrap">{formatDate(r.doc_date)}</span> },
    { header: 'Customer', cell: (r) => r.customers?.name },
    { header: 'Invoice', cell: (r) => <span className="whitespace-nowrap font-mono text-xs">{r.sales_invoice_header?.doc_no}</span> },
    { header: 'Reason', cell: (r) => r.reason },
    { header: 'Net', sortField: 'net_amount', className: 'text-right', cell: (r) => <span className="tabular-nums">{money(r.net_amount)}</span> },
    { header: 'Status', cell: (r) => <DocStatusBadge status={r.status} /> },
  ],
  exportColumns: [
    { header: 'Return no.', value: (r) => r.doc_no },
    { header: 'Date', value: (r) => formatDate(r.doc_date) },
    { header: 'Customer', value: (r) => r.customers?.name },
    { header: 'Invoice', value: (r) => r.sales_invoice_header?.doc_no },
    { header: 'Reason', value: (r) => r.reason },
    { header: 'Net amount', value: (r) => Number(r.net_amount) },
    { header: 'Status', value: (r) => r.status },
  ],
}
export const SalesReturnListPage = () => <DocListPage config={srConfig} />
