import { useQuery } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import { unwrap } from '@/lib/api'
import { useAuth } from '@/features/auth/AuthProvider'

export interface Category { id: string; name: string; parent_id: string | null; is_active: boolean }
export interface Uom { id: string; code: string; name: string; is_active: boolean }
export interface Godown { id: string; code: string; name: string; is_active: boolean }

function useShopLookup<T>(table: string, select: string, order: string) {
  const { shop } = useAuth()
  return useQuery({
    queryKey: [table, 'lookup', shop?.id],
    enabled: Boolean(shop),
    staleTime: 60_000,
    queryFn: async () => unwrap(await supabase.from(table).select(select).eq('shop_id', shop!.id).order(order)) as unknown as T[],
  })
}

export const useCategories = () => useShopLookup<Category>('categories', 'id, name, parent_id, is_active', 'name')
export const useUoms = () => useShopLookup<Uom>('uoms', 'id, code, name, is_active', 'code')
export const useGodowns = () => useShopLookup<Godown>('godowns', 'id, code, name, is_active', 'code')

/** Optional numeric form field: '' becomes 0. */
export const numberField = (v: unknown) => (v === '' || v === null || v === undefined ? 0 : Number(v))
