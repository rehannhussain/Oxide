import { useQuery } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import { unwrap } from '@/lib/api'
import { useAuth } from '@/features/auth/AuthProvider'
import { useGodowns } from '@/features/masters/lookups'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { formatAmount, formatDate } from '@/lib/utils'

export interface SupplierLite { id: string; code: string; name: string; is_active: boolean; payment_terms_days: number; credit_limit: number }

export function useSuppliers() {
  const { shop } = useAuth()
  return useQuery({
    queryKey: ['suppliers', 'lookup', shop?.id],
    enabled: Boolean(shop),
    staleTime: 60_000,
    queryFn: async () => unwrap(await supabase.from('suppliers').select('id, code, name, is_active, payment_terms_days, credit_limit').eq('shop_id', shop!.id).order('name')) as SupplierLite[],
  })
}

/** Active godowns the user may work in (respects per-user godown restrictions). `all` includes every godown, for display. */
export function useMyGodowns() {
  const { userId } = useAuth()
  const godowns = useGodowns()
  const mine = useQuery({
    queryKey: ['user_godowns', 'mine', userId],
    enabled: Boolean(userId),
    queryFn: async () => (unwrap(await supabase.from('user_godowns').select('godown_id').eq('user_id', userId!)) as { godown_id: string }[]).map((r) => r.godown_id),
  })
  const allowed = mine.data ?? []
  const data = godowns.data?.filter((g) => g.is_active && (allowed.length === 0 || allowed.includes(g.id)))
  return { data, all: godowns.data, isLoading: godowns.isLoading || mine.isLoading }
}

export function useSubLocations(godownId: string) {
  return useQuery({
    queryKey: ['sub_locations', 'by_godown', godownId],
    enabled: Boolean(godownId),
    staleTime: 60_000,
    queryFn: async () => unwrap(await supabase.from('sub_locations').select('id, code, name, is_active').eq('godown_id', godownId).order('code')) as { id: string; code: string; name: string; is_active: boolean }[],
  })
}

/** Supplier balance, terms and last purchase, shown next to a purchase document. */
export function SupplierPanel({ supplierId, currency }: { supplierId: string; currency: string }) {
  const { shop } = useAuth()
  const { data } = useQuery({
    queryKey: ['supplier_panel', supplierId],
    enabled: Boolean(supplierId && shop),
    queryFn: async () => {
      const [s, bal, last] = await Promise.all([
        supabase.from('suppliers').select('code, name, phone, payment_terms_days, credit_limit').eq('id', supplierId).single(),
        supabase.rpc('get_party_balance', { p_party_type: 'supplier', p_party_id: supplierId }),
        supabase.from('grn_header').select('doc_no, doc_date, net_amount').eq('supplier_id', supplierId).eq('status', 'posted').order('doc_date', { ascending: false }).limit(1).maybeSingle(),
      ])
      return { s: unwrap(s), balance: Number(bal.data ?? 0), last: last.data }
    },
  })
  return (
    <Card className="no-print">
      <CardHeader className="pb-2"><CardTitle>Supplier</CardTitle></CardHeader>
      <CardContent className="space-y-1.5 text-sm">
        {!supplierId && <p className="text-slate-400">Pick a supplier to see the balance and terms.</p>}
        {supplierId && data && (
          <>
            <p className="font-medium">{data.s.name}</p>
            {data.s.phone && <p className="text-slate-500">{data.s.phone}</p>}
            <div className="flex justify-between" data-testid="supplier-balance">
              <span className="text-slate-500">Balance</span>
              <span className={data.balance < 0 ? 'font-semibold text-danger' : 'font-semibold'}>
                {formatAmount(Math.abs(data.balance), currency)} {data.balance < 0 ? 'payable' : data.balance > 0 ? 'advance' : ''}
              </span>
            </div>
            <div className="flex justify-between"><span className="text-slate-500">Payment terms</span><span>{data.s.payment_terms_days ? `${data.s.payment_terms_days} days` : 'Cash'}</span></div>
            {Number(data.s.credit_limit) > 0 && <div className="flex justify-between"><span className="text-slate-500">Credit limit</span><span>{formatAmount(data.s.credit_limit, currency)}</span></div>}
            {data.last && <div className="flex justify-between"><span className="text-slate-500">Last GRN</span><span>{formatDate(data.last.doc_date)}</span></div>}
          </>
        )}
      </CardContent>
    </Card>
  )
}
