import { DocListPage, type DocListConfig } from '@/features/docs/DocListPage'
import { DocStatusBadge, type DocStatus } from '@/features/docs/DocStatusBadge'
import { Badge } from '@/components/ui/badge'
import { formatDate, formatQty } from '@/lib/utils'

const money = (n: number) => Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

interface StRow {
  id: string
  doc_no: string
  doc_date: string
  status: DocStatus
  two_step: boolean
  received_at: string | null
  total_qty: number
  total_value: number
  from_g: { code: string } | null
  to_g: { code: string } | null
}
/** "In transit" for a dispatched two-step transfer that is not received yet. */
export const TransferStatus = ({ status, receivedAt }: { status: DocStatus; receivedAt: string | null }) =>
  status === 'posted' && !receivedAt ? <Badge variant="warn">In transit</Badge> : <DocStatusBadge status={status} />

const stConfig: DocListConfig<StRow> = {
  table: 'stock_transfer_header',
  iface: 'stock_transfer',
  title: 'Stock Transfers',
  description: 'Stock moved between godowns and racks of this shop.',
  newLabel: 'New transfer',
  basePath: '/txn/transfers',
  select: 'id, doc_no, doc_date, status, two_step, received_at, total_qty, total_value, from_g:godowns!stock_transfer_header_from_godown_id_shop_id_fkey(code), to_g:godowns!stock_transfer_header_to_godown_id_shop_id_fkey(code)',
  searchColumns: ['doc_no', 'remarks'],
  searchPlaceholder: 'Transfer no., remarks',
  columns: [
    { header: 'Transfer no.', sortField: 'doc_no', cell: (r) => <span className="whitespace-nowrap font-mono text-xs">{r.doc_no}</span> },
    { header: 'Date', sortField: 'doc_date', cell: (r) => <span className="whitespace-nowrap">{formatDate(r.doc_date)}</span> },
    { header: 'From', cell: (r) => r.from_g?.code },
    { header: 'To', cell: (r) => r.to_g?.code },
    { header: 'Qty', className: 'text-right', cell: (r) => <span className="tabular-nums">{formatQty(r.total_qty)}</span> },
    { header: 'Value', sortField: 'total_value', className: 'text-right', cell: (r) => <span className="tabular-nums">{r.status === 'posted' ? money(r.total_value) : ''}</span> },
    { header: 'Status', cell: (r) => <TransferStatus status={r.status} receivedAt={r.received_at} /> },
  ],
  exportColumns: [
    { header: 'Transfer no.', value: (r) => r.doc_no },
    { header: 'Date', value: (r) => formatDate(r.doc_date) },
    { header: 'From', value: (r) => r.from_g?.code },
    { header: 'To', value: (r) => r.to_g?.code },
    { header: 'Qty', value: (r) => Number(r.total_qty) },
    { header: 'Value', value: (r) => Number(r.total_value) },
    { header: 'Status', value: (r) => (r.status === 'posted' && !r.received_at ? 'in transit' : r.status) },
  ],
}
export const TransferListPage = () => <DocListPage config={stConfig} />

export const ADJ_KINDS: Record<string, string> = { count: 'Physical count', damage: 'Damage', expiry: 'Expiry', opening: 'Opening stock', other: 'Other' }

interface SaRow {
  id: string
  doc_no: string
  doc_date: string
  status: DocStatus
  kind: string
  reason: string
  total_value: number
  godowns: { code: string } | null
}
const saConfig: DocListConfig<SaRow> = {
  table: 'stock_adjustment_header',
  iface: 'stock_adjustment',
  title: 'Stock Adjustments',
  description: 'Counts, damage, expiry and opening stock. Posting needs the Post (approve) right.',
  newLabel: 'New adjustment',
  basePath: '/txn/adjustments',
  select: 'id, doc_no, doc_date, status, kind, reason, total_value, godowns!stock_adjustment_header_godown_id_shop_id_fkey(code)',
  searchColumns: ['doc_no', 'reason', 'remarks'],
  searchPlaceholder: 'Adjustment no., reason',
  columns: [
    { header: 'Adjustment no.', sortField: 'doc_no', cell: (r) => <span className="whitespace-nowrap font-mono text-xs">{r.doc_no}</span> },
    { header: 'Date', sortField: 'doc_date', cell: (r) => <span className="whitespace-nowrap">{formatDate(r.doc_date)}</span> },
    { header: 'Godown', cell: (r) => r.godowns?.code },
    { header: 'Type', cell: (r) => ADJ_KINDS[r.kind] },
    { header: 'Reason', cell: (r) => r.reason },
    { header: 'Value', className: 'text-right', cell: (r) => <span className={Number(r.total_value) < 0 ? 'tabular-nums text-danger' : 'tabular-nums'}>{r.status === 'posted' ? money(r.total_value) : ''}</span> },
    { header: 'Status', cell: (r) => <DocStatusBadge status={r.status} /> },
  ],
  exportColumns: [
    { header: 'Adjustment no.', value: (r) => r.doc_no },
    { header: 'Date', value: (r) => formatDate(r.doc_date) },
    { header: 'Godown', value: (r) => r.godowns?.code },
    { header: 'Type', value: (r) => ADJ_KINDS[r.kind] },
    { header: 'Reason', value: (r) => r.reason },
    { header: 'Value', value: (r) => Number(r.total_value) },
    { header: 'Status', value: (r) => r.status },
  ],
}
export const AdjustmentListPage = () => <DocListPage config={saConfig} />
