import { Navigate, useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { KeyRound } from 'lucide-react'
import { useAuth } from '@/features/auth/AuthProvider'
import { ChangePasswordForm } from '@/features/auth/ChangePasswordForm'
import { Button } from '@/components/ui/button'

export function ForceChangePasswordPage() {
  const { profile, refresh, logout } = useAuth()
  const navigate = useNavigate()
  if (!profile) return <Navigate to="/login" replace />

  return (
    <div className="flex min-h-full items-center justify-center bg-navy-950 p-4">
      <div className="w-full max-w-sm rounded-xl bg-white p-8 shadow-2xl">
        <div className="mb-5 flex items-center gap-3">
          <KeyRound className="h-6 w-6 text-accent" />
          <div>
            <h1 className="text-lg font-semibold">Set a new password</h1>
            <p className="text-sm text-slate-500">Hi {profile.full_name}, please choose your own password to continue.</p>
          </div>
        </div>
        <ChangePasswordForm
          onDone={async () => {
            await refresh()
            toast.success('Password changed')
            navigate('/', { replace: true })
          }}
        />
        <Button variant="link" className="mt-3 px-0" onClick={() => logout()}>
          Logout
        </Button>
      </div>
    </div>
  )
}
