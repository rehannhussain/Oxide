import { Navigate, Outlet, useLocation } from 'react-router-dom'
import { Loader2 } from 'lucide-react'
import { useAuth } from './AuthProvider'
import { AccessDeniedPage } from '@/pages/AccessDeniedPage'
import type { PermAction } from '@/lib/permissions'

function FullPageSpinner() {
  return (
    <div className="flex h-full items-center justify-center">
      <Loader2 className="h-6 w-6 animate-spin text-accent" />
    </div>
  )
}

/** Signed in, account usable and password already changed. */
export function RequireAuth() {
  const { loading, profile } = useAuth()
  const location = useLocation()
  if (loading) return <FullPageSpinner />
  if (!profile) return <Navigate to="/login" replace state={{ from: location }} />
  if (profile.must_change_password) return <Navigate to="/change-password" replace />
  return <Outlet />
}

/** Shows Access Denied when the user lacks the right, even on a typed-in URL. */
export function RequirePerm({ iface, action = 'view', children }: { iface: string; action?: PermAction; children: React.ReactNode }) {
  const { can, shop } = useAuth()
  if (!shop || !can(iface, action)) return <AccessDeniedPage />
  return <>{children}</>
}

export function RequireSuperAdmin({ children }: { children: React.ReactNode }) {
  const { isSuperAdmin } = useAuth()
  return isSuperAdmin ? <>{children}</> : <AccessDeniedPage />
}
