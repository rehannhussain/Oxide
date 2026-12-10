import { useQuery } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/features/auth/AuthProvider'

/** Signed URL of the shop logo (private bucket), for printed documents. */
export function useShopLogo(): string | null {
  const { shop } = useAuth()
  const { data } = useQuery({
    queryKey: ['shop_logo', shop?.logo_path],
    enabled: Boolean(shop?.logo_path),
    staleTime: 50 * 60_000,
    queryFn: async () => (await supabase.storage.from('shop-files').createSignedUrl(shop!.logo_path!, 3600)).data?.signedUrl ?? null,
  })
  return data ?? null
}
