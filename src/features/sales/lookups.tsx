import { useQuery } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import { unwrap } from '@/lib/api'
import { useAuth } from '@/features/auth/AuthProvider'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { formatAmount } from '@/lib/utils'

export interface CustomerLite { id: string; code: string; name: string; customer_type: 'walk_in' | 'regular' | 'wholesale'; is_active: boolean; credit_limit: number; phone: string | null; payment_terms_days: number }

export function useCustomers() {
  const { shop } = useAuth()
  return useQuery({
    queryKey: ['customers', 'lookup', shop?.id],
    enabled: Boolean(shop),
    staleTime: 60_000,
    queryFn: async () => unwrap(await supabase.from('customers')
      .select('id, code, name, customer_type, is_active, credit_limit, phone, payment_terms_days').eq('shop_id', shop!.id).order('name')) as CustomerLite[],
  })
}

export interface LocStock { item_id: string; sub_location_id: string | null; sub_location_code: string | null; qty: number }

/** Posted stock per rack for the given items in one godown. */
export function useStockAt(godownId: string, itemIds: string[]) {
  const key = [...new Set(itemIds)].sort()
  return useQuery({
    queryKey: ['stock_at', godownId, key],
    enabled: Boolean(godownId) && key.length > 0,
    queryFn: async () => (unwrap(await supabase.from('v_current_stock').select('item_id, sub_location_id, sub_location_code, qty')
      .eq('godown_id', godownId).in('item_id', key)) as LocStock[]).map((r) => ({ ...r, qty: Number(r.qty) })),
  })
}

/** Customer balance and credit limit next to a sales document. `unpaid` is this invoice's credit part. */
export function CustomerPanel({ customer, currency, unpaid }: { customer: CustomerLite | undefined; currency: string; unpaid: number }) {
  const { data } = useQuery({
    queryKey: ['customer_panel', customer?.id],
    enabled: Boolean(customer),
    queryFn: async () => Number((await supabase.rpc('get_party_balance', { p_party_type: 'customer', p_party_id: customer!.id })).data ?? 0),
  })
  const balance = data ?? 0
  const limit = Number(customer?.credit_limit ?? 0)
  const over = limit > 0 && balance + unpaid > limit
  return (
    <Card className="no-print">
      <CardHeader className="pb-2"><CardTitle>Customer</CardTitle></CardHeader>
      <CardContent className="space-y-1.5 text-sm">
        {!customer && <p className="text-slate-400">Pick a customer, or leave Walk-in for a counter sale.</p>}
        {customer && (
          <>
            <p className="font-medium">{customer.name}</p>
            {customer.phone && <p className="text-slate-500">{customer.phone}</p>}
            {customer.customer_type !== 'walk_in' && (
              <>
                <div className="flex justify-between" data-testid="customer-balance">
                  <span className="text-slate-500">Balance</span>
                  <span className="font-semibold">{formatAmount(Math.abs(balance), currency)} {balance > 0 ? 'receivable' : balance < 0 ? 'advance' : ''}</span>
                </div>
                <div className="flex justify-between"><span className="text-slate-500">Credit limit</span><span>{limit > 0 ? formatAmount(limit, currency) : 'None'}</span></div>
                {limit > 0 && <div className="flex justify-between"><span className="text-slate-500">After this invoice</span><span>{formatAmount(balance + unpaid, currency)}</span></div>}
                {over && <Badge variant="danger" data-testid="credit-warning">Over credit limit by {formatAmount(balance + unpaid - limit, currency)}</Badge>}
              </>
            )}
          </>
        )}
      </CardContent>
    </Card>
  )
}
