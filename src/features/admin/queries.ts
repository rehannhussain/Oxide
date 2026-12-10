import { useQuery } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import { unwrap } from '@/lib/api'
import { useAuth } from '@/features/auth/AuthProvider'
import type { InterfaceRow } from './PermissionMatrix'

export interface Role {
  id: string
  shop_id: string
  name: string
  description: string | null
  is_predefined: boolean
}

export function useInterfaces() {
  return useQuery({
    queryKey: ['interfaces'],
    staleTime: Infinity,
    queryFn: async () => unwrap(await supabase.from('interfaces').select('*').order('sort')) as InterfaceRow[],
  })
}

export function useRoles() {
  const { shop } = useAuth()
  return useQuery({
    queryKey: ['roles', shop?.id],
    enabled: Boolean(shop),
    queryFn: async () => unwrap(await supabase.from('roles').select('*').eq('shop_id', shop!.id).order('name')) as Role[],
  })
}

export async function fetchRoleKeys(roleId: string | null): Promise<Set<string>> {
  if (!roleId) return new Set()
  const rows = unwrap(await supabase.from('role_permissions').select('interface_code, action').eq('role_id', roleId))
  return new Set((rows ?? []).map((r) => `${r.interface_code}:${r.action}`))
}
