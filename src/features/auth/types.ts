import type { PermissionSet } from '@/lib/permissions'

export type UserLevel = 'super_admin' | 'shop_admin' | 'user'

export interface Shop {
  id: string
  code: string
  name: string
  address: string | null
  phone: string | null
  ntn: string | null
  strn: string | null
  logo_path: string | null
  doc_prefix: string
  status: 'active' | 'suspended'
  created_at: string
}

export interface Profile {
  id: string
  username: string
  full_name: string
  level: UserLevel
  shop_id: string | null
  role_id: string | null
  active_shop_id: string | null
  is_active: boolean
  is_locked: boolean
  must_change_password: boolean
  last_login_at: string | null
}

export interface ShopSettings {
  shop_id: string
  currency: string
  session_timeout_minutes: number
  default_tax_pct: number
  allow_negative_stock: boolean
}

export interface AuthState {
  loading: boolean
  userId: string | null
  profile: Profile | null
  /** Shop the user works in (for the Super Admin: the shop switched into, if any). */
  shop: Shop | null
  settings: ShopSettings | null
  roleName: string | null
  permissions: PermissionSet
}
