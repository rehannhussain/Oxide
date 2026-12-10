import { Navigate } from 'react-router-dom'
import { useAuth } from '@/features/auth/AuthProvider'
import { ALL_NAV_ITEMS } from '@/lib/nav'

/** Sends the user to the first screen they are allowed to view. */
export function HomeRedirect() {
  const { can, isSuperAdmin, shop } = useAuth()
  if (isSuperAdmin && !shop) return <Navigate to="/system/shops" replace />
  const first = ALL_NAV_ITEMS.find((i) => can(i.iface, 'view'))
  return <Navigate to={first?.path ?? '/profile'} replace />
}
