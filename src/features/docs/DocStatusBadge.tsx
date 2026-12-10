import { Badge } from '@/components/ui/badge'

export type DocStatus = 'draft' | 'posted' | 'cancelled'

export function DocStatusBadge({ status }: { status: DocStatus }) {
  if (status === 'posted') return <Badge variant="ok">Posted</Badge>
  if (status === 'cancelled') return <Badge variant="danger">Cancelled</Badge>
  return <Badge variant="warn">Draft</Badge>
}
