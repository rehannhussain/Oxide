import { DocListPage, type DocListConfig } from '@/features/docs/DocListPage'
import { DocStatusBadge, type DocStatus } from '@/features/docs/DocStatusBadge'
import { formatDate } from '@/lib/utils'

interface GrnRow {
  id: string
  doc_no: string
  doc_date: string
  status: DocStatus
  net_amount: number
  supplier_invoice_no: string | null
  suppliers: { code: string; name: string } | null
  godowns: { code: string } | null
}
const money = (n: number) => Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

const grnConfig: DocListConfig<GrnRow> = {
  table: 'grn_header',
  iface: 'grn',
  title: 'Goods Receipt Notes',
  description: 'Stock received from suppliers.',
  newLabel: 'New GRN',
  basePath: '/txn/grn',
  select: 'id, doc_no, doc_date, status, net_amount, supplier_invoice_no, suppliers!grn_header_supplier_id_shop_id_fkey(code, name), godowns!grn_header_godown_id_shop_id_fkey(code)',
  searchColumns: ['doc_no', 'supplier_invoice_no', 'remarks'],
  searchPlaceholder: 'GRN no., supplier invoice, remarks',
  columns: [
    { header: 'GRN no.', sortField: 'doc_no', cell: (r) => <span className="whitespace-nowrap font-mono text-xs">{r.doc_no}</span> },
    { header: 'Date', sortField: 'doc_date', cell: (r) => <span className="whitespace-nowrap">{formatDate(r.doc_date)}</span> },
    { header: 'Supplier', cell: (r) => r.suppliers?.name },
    { header: 'Godown', cell: (r) => r.godowns?.code },
    { header: 'Supplier inv.', cell: (r) => r.supplier_invoice_no },
    { header: 'Net', sortField: 'net_amount', className: 'text-right', cell: (r) => <span className="tabular-nums">{money(r.net_amount)}</span> },
    { header: 'Status', cell: (r) => <DocStatusBadge status={r.status} /> },
  ],
  exportColumns: [
    { header: 'GRN no.', value: (r) => r.doc_no },
    { header: 'Date', value: (r) => formatDate(r.doc_date) },
    { header: 'Supplier', value: (r) => r.suppliers?.name },
    { header: 'Godown', value: (r) => r.godowns?.code },
    { header: 'Supplier invoice', value: (r) => r.supplier_invoice_no },
    { header: 'Net amount', value: (r) => Number(r.net_amount) },
    { header: 'Status', value: (r) => r.status },
  ],
}
export const GrnListPage = () => <DocListPage config={grnConfig} />

interface PrRow {
  id: string
  doc_no: string
  doc_date: string
  status: DocStatus
  net_amount: number
  reason: string
  suppliers: { name: string } | null
  grn_header: { doc_no: string } | null
}
const prConfig: DocListConfig<PrRow> = {
  table: 'purchase_return_header',
  iface: 'purchase_return',
  title: 'Purchase Returns',
  description: 'Goods sent back to suppliers against a posted GRN.',
  newLabel: 'New return',
  basePath: '/txn/purchase-returns',
  select: 'id, doc_no, doc_date, status, net_amount, reason, suppliers!purchase_return_header_supplier_id_shop_id_fkey(name), grn_header!purchase_return_header_grn_id_shop_id_fkey(doc_no)',
  searchColumns: ['doc_no', 'reason', 'remarks'],
  searchPlaceholder: 'Return no., reason',
  columns: [
    { header: 'Return no.', sortField: 'doc_no', cell: (r) => <span className="whitespace-nowrap font-mono text-xs">{r.doc_no}</span> },
    { header: 'Date', sortField: 'doc_date', cell: (r) => <span className="whitespace-nowrap">{formatDate(r.doc_date)}</span> },
    { header: 'Supplier', cell: (r) => r.suppliers?.name },
    { header: 'GRN', cell: (r) => <span className="whitespace-nowrap font-mono text-xs">{r.grn_header?.doc_no}</span> },
    { header: 'Reason', cell: (r) => r.reason },
    { header: 'Net', sortField: 'net_amount', className: 'text-right', cell: (r) => <span className="tabular-nums">{money(r.net_amount)}</span> },
    { header: 'Status', cell: (r) => <DocStatusBadge status={r.status} /> },
  ],
  exportColumns: [
    { header: 'Return no.', value: (r) => r.doc_no },
    { header: 'Date', value: (r) => formatDate(r.doc_date) },
    { header: 'Supplier', value: (r) => r.suppliers?.name },
    { header: 'GRN', value: (r) => r.grn_header?.doc_no },
    { header: 'Reason', value: (r) => r.reason },
    { header: 'Net amount', value: (r) => Number(r.net_amount) },
    { header: 'Status', value: (r) => r.status },
  ],
}
export const PurchaseReturnListPage = () => <DocListPage config={prConfig} />
