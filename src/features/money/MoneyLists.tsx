import { DocListPage, type DocListConfig } from '@/features/docs/DocListPage'
import { DocStatusBadge, type DocStatus } from '@/features/docs/DocStatusBadge'
import { Badge } from '@/components/ui/badge'
import { formatDate } from '@/lib/utils'

const money = (n: number) => Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
export const METHODS: Record<string, string> = { cash: 'Cash', bank: 'Bank transfer', cheque: 'Cheque' }

interface Row {
  id: string
  doc_no: string
  doc_date: string
  status: DocStatus
  method: string
  cheque_no: string | null
  reference: string | null
  amount: number
  is_refund: boolean
  party: { code: string; name: string } | null
}

function config(kind: 'SP' | 'CR'): DocListConfig<Row> {
  const sp = kind === 'SP'
  const partyLabel = sp ? 'Supplier' : 'Customer'
  return {
    table: sp ? 'supplier_payments' : 'customer_receipts',
    iface: sp ? 'supplier_payment' : 'customer_receipt',
    title: sp ? 'Supplier Payments' : 'Customer Receipts',
    description: sp ? 'Money paid to suppliers, allocated to GRNs or kept on account.' : 'Money received from customers, allocated to invoices or kept on account.',
    newLabel: sp ? 'New payment' : 'New receipt',
    basePath: sp ? '/txn/supplier-payments' : '/txn/customer-receipts',
    select: sp
      ? 'id, doc_no, doc_date, status, method, cheque_no, reference, amount, is_refund, party:suppliers!supplier_payments_supplier_id_shop_id_fkey(code, name)'
      : 'id, doc_no, doc_date, status, method, cheque_no, reference, amount, is_refund, party:customers!customer_receipts_customer_id_shop_id_fkey(code, name)',
    searchColumns: ['doc_no', 'cheque_no', 'reference', 'remarks'],
    searchPlaceholder: 'Voucher no., cheque, reference',
    columns: [
      { header: 'Voucher no.', sortField: 'doc_no', cell: (r) => <span className="whitespace-nowrap font-mono text-xs">{r.doc_no}</span> },
      { header: 'Date', sortField: 'doc_date', cell: (r) => <span className="whitespace-nowrap">{formatDate(r.doc_date)}</span> },
      { header: partyLabel, cell: (r) => r.party?.name },
      { header: 'Method', cell: (r) => <>{METHODS[r.method]}{r.cheque_no && <span className="text-xs text-slate-500"> #{r.cheque_no}</span>}</> },
      { header: 'Amount', sortField: 'amount', className: 'text-right', cell: (r) => <span className="tabular-nums">{money(r.amount)}</span> },
      { header: 'Status', cell: (r) => <span className="flex gap-1"><DocStatusBadge status={r.status} />{r.is_refund && <Badge variant="info">Refund</Badge>}</span> },
    ],
    exportColumns: [
      { header: 'Voucher no.', value: (r) => r.doc_no },
      { header: 'Date', value: (r) => formatDate(r.doc_date) },
      { header: partyLabel, value: (r) => r.party?.name },
      { header: 'Method', value: (r) => METHODS[r.method] },
      { header: 'Cheque no.', value: (r) => r.cheque_no },
      { header: 'Reference', value: (r) => r.reference },
      { header: 'Amount', value: (r) => Number(r.amount) },
      { header: 'Refund', value: (r) => (r.is_refund ? 'yes' : '') },
      { header: 'Status', value: (r) => r.status },
    ],
  }
}
const spConfig = config('SP')
const crConfig = config('CR')
export const SupplierPaymentListPage = () => <DocListPage config={spConfig} />
export const CustomerReceiptListPage = () => <DocListPage config={crConfig} />
