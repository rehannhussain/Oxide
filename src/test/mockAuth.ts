import { vi } from 'vitest'
import type { PermissionSet } from '@/lib/permissions'

export function mockAuth(over: { permissions?: PermissionSet; level?: 'super_admin' | 'shop_admin' | 'user'; withShop?: boolean } = {}) {
  const permissions = over.permissions ?? {}
  const level = over.level ?? 'user'
  return {
    loading: false,
    userId: 'u1',
    profile: { id: 'u1', username: 'ali', full_name: 'Ali', level, shop_id: 's1', role_id: 'r1', active_shop_id: null, is_active: true, is_locked: false, must_change_password: false, last_login_at: null },
    shop: over.withShop === false ? null : { id: 's1', code: 'SAD', name: 'Saddar Computers', status: 'active' },
    settings: { shop_id: 's1', currency: 'PKR', session_timeout_minutes: 30, default_tax_pct: 0, allow_negative_stock: false },
    roleName: 'Store Keeper',
    permissions,
    isSuperAdmin: level === 'super_admin',
    logoutReason: null,
    can: (iface: string, action = 'view') => Boolean((permissions as Record<string, Record<string, boolean>>)[iface]?.[action]),
    login: vi.fn(),
    logout: vi.fn(),
    refresh: vi.fn(),
  }
}
