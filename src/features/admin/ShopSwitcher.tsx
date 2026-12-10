import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { supabase } from '@/lib/supabase'
import { unwrap } from '@/lib/api'
import { useAuth } from '@/features/auth/AuthProvider'
import { NativeSelect } from '@/components/ui/select'

/** Super Admin only: pick which shop to work in. */
export function ShopSwitcher() {
  const { shop, refresh } = useAuth()
  const qc = useQueryClient()
  const navigate = useNavigate()
  const { data: shops = [] } = useQuery({
    queryKey: ['shops', 'switcher'],
    queryFn: async () => unwrap(await supabase.from('shops').select('id, code, name, status').order('name')),
  })

  const switchTo = async (id: string) => {
    const { error } = await supabase.rpc('switch_shop', { p_shop: id || null })
    if (error) return toast.error(error.message)
    await refresh()
    qc.invalidateQueries()
    navigate(id ? '/' : '/system/shops')
  }

  return (
    <NativeSelect value={shop?.id ?? ''} onChange={(e) => switchTo(e.target.value)} className="w-48 sm:w-64" aria-label="Switch shop">
      <option value="">All shops (system view)</option>
      {shops.map((s) => (
        <option key={s.id} value={s.id}>
          {s.name} ({s.code}){s.status === 'suspended' ? ' – suspended' : ''}
        </option>
      ))}
    </NativeSelect>
  )
}
