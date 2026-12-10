import { toast } from 'sonner'
import { useAuth } from '@/features/auth/AuthProvider'
import { ChangePasswordForm } from '@/features/auth/ChangePasswordForm'
import { PageHeader } from '@/components/layout/AppShell'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { formatDateTime } from '@/lib/utils'

export function ProfilePage() {
  const { profile, shop, roleName } = useAuth()
  if (!profile) return null
  const rows: [string, string][] = [
    ['Username', profile.username],
    ['Name', profile.full_name],
    ['Shop', shop?.name ?? (profile.level === 'super_admin' ? 'All shops (Super Admin)' : '')],
    ['Role', profile.level === 'user' ? (roleName ?? 'No role') : profile.level === 'shop_admin' ? 'Shop Admin' : 'Super Admin'],
    ['Last login', formatDateTime(profile.last_login_at)],
  ]
  return (
    <div className="max-w-3xl">
      <PageHeader title="My profile" />
      <div className="grid gap-5 md:grid-cols-2">
        <Card>
          <CardHeader><CardTitle>Account</CardTitle></CardHeader>
          <CardContent>
            <dl className="space-y-2 text-sm">
              {rows.map(([k, v]) => (
                <div key={k} className="flex justify-between gap-4">
                  <dt className="text-slate-500">{k}</dt>
                  <dd className="font-medium">{v}</dd>
                </div>
              ))}
            </dl>
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle>Change password</CardTitle></CardHeader>
          <CardContent>
            <ChangePasswordForm onDone={() => toast.success('Password changed')} />
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
