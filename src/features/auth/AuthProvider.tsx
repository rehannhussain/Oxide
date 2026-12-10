import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { setRememberMe, supabase } from '@/lib/supabase'
import { callFunction } from '@/lib/api'
import type { PermAction, PermissionSet } from '@/lib/permissions'
import type { AuthState, Profile, Shop, ShopSettings } from './types'

interface AuthContextValue extends AuthState {
  login: (username: string, password: string, remember: boolean) => Promise<{ mustChangePassword: boolean }>
  logout: (reason?: string) => Promise<void>
  refresh: () => Promise<void>
  can: (iface: string, action?: PermAction) => boolean
  isSuperAdmin: boolean
  logoutReason: string | null
}

const AuthContext = createContext<AuthContextValue | null>(null)

const EMPTY: AuthState = {
  loading: true,
  userId: null,
  profile: null,
  shop: null,
  settings: null,
  roleName: null,
  permissions: {},
}

async function loadState(userId: string): Promise<AuthState> {
  const { data: profile, error } = await supabase.from('profiles').select('*').eq('id', userId).maybeSingle<Profile>()
  if (error || !profile) return { ...EMPTY, loading: false }

  const shopId = profile.level === 'super_admin' ? profile.active_shop_id : profile.shop_id
  const [shopRes, settingsRes, roleRes, permRes] = await Promise.all([
    shopId ? supabase.from('shops').select('*').eq('id', shopId).maybeSingle<Shop>() : Promise.resolve({ data: null }),
    shopId
      ? supabase.from('settings').select('shop_id, currency, session_timeout_minutes, default_tax_pct, allow_negative_stock').eq('shop_id', shopId).maybeSingle<ShopSettings>()
      : Promise.resolve({ data: null }),
    profile.role_id ? supabase.from('roles').select('name').eq('id', profile.role_id).maybeSingle() : Promise.resolve({ data: null }),
    supabase.rpc('my_permissions'),
  ])

  const permissions: PermissionSet = {}
  for (const row of (permRes.data ?? []) as { interface_code: string; action: PermAction }[]) {
    ;(permissions[row.interface_code] ??= {})[row.action] = true
  }

  return {
    loading: false,
    userId,
    profile,
    shop: (shopRes.data as Shop | null) ?? null,
    settings: (settingsRes.data as ShopSettings | null) ?? null,
    roleName: (roleRes.data as { name: string } | null)?.name ?? null,
    permissions,
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>(EMPTY)
  const [logoutReason, setLogoutReason] = useState<string | null>(null)
  const queryClient = useQueryClient()

  const refresh = useCallback(async () => {
    const { data } = await supabase.auth.getSession()
    const uid = data.session?.user.id
    setState(uid ? await loadState(uid) : { ...EMPTY, loading: false })
  }, [])

  useEffect(() => {
    refresh()
    const { data: sub } = supabase.auth.onAuthStateChange((event) => {
      if (event === 'SIGNED_OUT') {
        setState({ ...EMPTY, loading: false })
        queryClient.clear()
      }
    })
    return () => sub.subscription.unsubscribe()
  }, [refresh, queryClient])

  const login = useCallback(
    async (username: string, password: string, remember: boolean) => {
      setRememberMe(remember)
      const res = await callFunction<{
        session: { access_token: string; refresh_token: string }
        must_change_password: boolean
      }>('auth-login', { username, password })
      const { error } = await supabase.auth.setSession(res.session)
      if (error) throw new Error(error.message)
      setLogoutReason(null)
      await refresh()
      return { mustChangePassword: res.must_change_password }
    },
    [refresh],
  )

  const logout = useCallback(async (reason?: string) => {
    setLogoutReason(reason ?? null)
    await supabase.auth.signOut()
  }, [])

  const value = useMemo<AuthContextValue>(
    () => ({
      ...state,
      login,
      logout,
      refresh,
      logoutReason,
      isSuperAdmin: state.profile?.level === 'super_admin',
      can: (iface, action = 'view') => Boolean(state.permissions[iface]?.[action]),
    }),
    [state, login, logout, refresh, logoutReason],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth() {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider')
  return ctx
}
