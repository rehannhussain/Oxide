import { useState } from 'react'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { Navigate, useNavigate } from 'react-router-dom'
import { Eye, EyeOff, Loader2, PackageOpen } from 'lucide-react'
import { useAuth } from '@/features/auth/AuthProvider'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Checkbox } from '@/components/ui/checkbox'

const schema = z.object({
  username: z.string().trim().min(1, 'Enter your username'),
  password: z.string().min(1, 'Enter your password'),
  remember: z.boolean(),
})
type FormValues = z.infer<typeof schema>

export function LoginPage() {
  const { login, profile, loading, logoutReason } = useAuth()
  const navigate = useNavigate()
  const [showPassword, setShowPassword] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const { register, handleSubmit, setValue, watch, formState } = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: { username: '', password: '', remember: localStorage.getItem('shopstock.remember') !== '0' },
  })

  if (!loading && profile) return <Navigate to={profile.must_change_password ? '/change-password' : '/'} replace />

  const onSubmit = async (v: FormValues) => {
    setError(null)
    try {
      const { mustChangePassword } = await login(v.username, v.password, v.remember)
      navigate(mustChangePassword ? '/change-password' : '/', { replace: true })
    } catch (e) {
      setError((e as Error).message)
    }
  }

  return (
    <div className="flex min-h-full items-center justify-center bg-navy-950 p-4">
      <div className="w-full max-w-sm rounded-xl bg-white p-8 shadow-2xl">
        <div className="mb-6 flex flex-col items-center gap-2">
          <div className="flex h-12 w-12 items-center justify-center rounded-lg bg-accent text-white">
            <PackageOpen className="h-6 w-6" />
          </div>
          <h1 className="text-xl font-bold">ShopStock ERP</h1>
          <p className="text-sm text-slate-500">Sign in to your shop</p>
        </div>

        {(error || logoutReason) && (
          <div role="alert" className={`mb-4 rounded-md px-3 py-2 text-sm ${error ? 'bg-red-50 text-danger' : 'bg-amber-50 text-amber-800'}`}>
            {error ?? logoutReason}
          </div>
        )}

        <form onSubmit={handleSubmit(onSubmit)} className="space-y-4" noValidate>
          <div className="space-y-1.5">
            <Label htmlFor="username">Username</Label>
            <Input id="username" autoComplete="username" autoFocus {...register('username')} />
            {formState.errors.username && <p className="text-xs text-danger">{formState.errors.username.message}</p>}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="password">Password</Label>
            <div className="relative">
              <Input id="password" type={showPassword ? 'text' : 'password'} autoComplete="current-password" className="pr-10" {...register('password')} />
              <button
                type="button"
                className="absolute right-2 top-2 text-slate-400 hover:text-slate-700"
                onClick={() => setShowPassword((s) => !s)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
              >
                {showPassword ? <EyeOff className="h-5 w-5" /> : <Eye className="h-5 w-5" />}
              </button>
            </div>
            {formState.errors.password && <p className="text-xs text-danger">{formState.errors.password.message}</p>}
          </div>
          <label className="flex items-center gap-2 text-sm text-slate-600">
            <Checkbox checked={watch('remember')} onCheckedChange={(c) => setValue('remember', c === true)} />
            Remember me
          </label>
          <Button type="submit" className="w-full" disabled={formState.isSubmitting}>
            {formState.isSubmitting && <Loader2 className="h-4 w-4 animate-spin" />}
            Sign in
          </Button>
        </form>
      </div>
    </div>
  )
}
