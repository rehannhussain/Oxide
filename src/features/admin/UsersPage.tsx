import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { toast } from 'sonner'
import { KeyRound, LockOpen, Pencil, Plus, ShieldCheck, Warehouse } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { callFunction, unwrap } from '@/lib/api'
import { useAuth } from '@/features/auth/AuthProvider'
import type { Profile } from '@/features/auth/types'
import { passwordRule } from '@/features/auth/ChangePasswordForm'
import { PageHeader } from '@/components/layout/AppShell'
import { ListToolbar, Pager, SortHeader } from '@/components/ListToolbar'
import { useListState } from '@/hooks/useListState'
import { exportExcel, exportPdf, type ExportColumn } from '@/lib/export'
import { Card } from '@/components/ui/card'
import { Table, TBody, TD, TH, THead, TR } from '@/components/ui/table'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { NativeSelect } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { formatDateTime } from '@/lib/utils'
import { fetchRoleKeys, useInterfaces, useRoles, type Role } from './queries'
import { PermissionMatrix, permKey } from './PermissionMatrix'
import { useGodowns } from '@/features/masters/lookups'
import { Checkbox } from '@/components/ui/checkbox'

type UserRow = Profile & { roles: { name: string } | null }

function levelLabel(u: UserRow) {
  if (u.level === 'shop_admin') return 'Shop Admin'
  return u.roles?.name ?? 'No role'
}

function StatusBadge({ u }: { u: UserRow }) {
  if (u.is_locked) return <Badge variant="danger">Locked</Badge>
  if (!u.is_active) return <Badge variant="neutral">Disabled</Badge>
  if (u.must_change_password) return <Badge variant="warn">Must change password</Badge>
  return <Badge variant="ok">Active</Badge>
}

const COLUMNS: ExportColumn<UserRow>[] = [
  { header: 'Username', value: (u) => u.username },
  { header: 'Name', value: (u) => u.full_name },
  { header: 'Role', value: levelLabel },
  { header: 'Status', value: (u) => (u.is_locked ? 'Locked' : u.is_active ? 'Active' : 'Disabled') },
  { header: 'Last login', value: (u) => formatDateTime(u.last_login_at) },
]

export function UsersPage() {
  const { shop, can, isSuperAdmin, profile: me } = useAuth()
  const list = useListState('username')
  const [roleFilter, setRoleFilter] = useState('')
  const [creating, setCreating] = useState(false)
  const [editing, setEditing] = useState<UserRow | null>(null)
  const [resetting, setResetting] = useState<UserRow | null>(null)
  const [overriding, setOverriding] = useState<UserRow | null>(null)
  const [godownUser, setGodownUser] = useState<UserRow | null>(null)
  const qc = useQueryClient()
  const { data: roles = [] } = useRoles()

  const query = () => {
    let q = supabase.from('profiles').select('*, roles:role_id (name)', { count: 'exact' }).eq('shop_id', shop!.id)
    if (list.debounced) q = q.or(`username.ilike.%${list.debounced}%,full_name.ilike.%${list.debounced}%`)
    if (roleFilter === '__admin') q = q.eq('level', 'shop_admin')
    else if (roleFilter) q = q.eq('role_id', roleFilter)
    return q.order(list.sort.field, { ascending: list.sort.asc })
  }

  const { data, isLoading } = useQuery({
    queryKey: ['users', shop?.id, list.debounced, list.sort, list.page, roleFilter],
    enabled: Boolean(shop),
    queryFn: async () => {
      const res = await query().range(...list.range)
      if (res.error) throw new Error(res.error.message)
      return { rows: (res.data ?? []) as UserRow[], total: res.count ?? 0 }
    },
  })

  const unlock = useMutation({
    mutationFn: async (u: UserRow) => unwrap(await supabase.rpc('admin_unlock_user', { p_user: u.id })),
    onSuccess: () => {
      toast.success('Account unlocked')
      qc.invalidateQueries({ queryKey: ['users'] })
    },
    onError: (e) => toast.error((e as Error).message),
  })

  const manageable = (u: UserRow) => u.id !== me?.id && (isSuperAdmin || u.level === 'user')
  const allRows = async () => ((await query()).data ?? []) as UserRow[]
  if (!shop) return null

  return (
    <div>
      <PageHeader
        title="Users"
        description={`People who can sign in to ${shop.name}`}
        actions={can('users', 'create') && <Button onClick={() => setCreating(true)}><Plus className="h-4 w-4" /> New user</Button>}
      />
      <Card>
        <div className="p-3 pb-0">
          <ListToolbar
            search={list.search}
            onSearch={list.setSearch}
            placeholder="Search username or name"
            filters={
              <NativeSelect value={roleFilter} onChange={(e) => { setRoleFilter(e.target.value); list.setPage(0) }} className="w-44" aria-label="Filter by role">
                <option value="">All roles</option>
                <option value="__admin">Shop Admin</option>
                {roles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
              </NativeSelect>
            }
            canExport={can('users', 'export')}
            canPrint={can('users', 'print')}
            onExcel={async () => exportExcel({ title: 'Users', columns: COLUMNS, rows: await allRows(), fileName: 'users' })}
            onPdf={async () => exportPdf({ title: 'Users', shopName: shop.name, columns: COLUMNS, rows: await allRows(), fileName: 'users' })}
          />
        </div>
        <Table>
          <THead>
            <tr>
              <TH><SortHeader label="Username" field="username" sort={list.sort} onSort={list.toggleSort} /></TH>
              <TH><SortHeader label="Name" field="full_name" sort={list.sort} onSort={list.toggleSort} /></TH>
              <TH>Role</TH>
              <TH>Status</TH>
              <TH className="hidden md:table-cell"><SortHeader label="Last login" field="last_login_at" sort={list.sort} onSort={list.toggleSort} /></TH>
              <TH className="no-print text-right">Actions</TH>
            </tr>
          </THead>
          <TBody>
            {isLoading && <TR><TD colSpan={6} className="py-6 text-center text-slate-400">Loading…</TD></TR>}
            {data?.rows.length === 0 && <TR><TD colSpan={6} className="py-6 text-center text-slate-400">No users found</TD></TR>}
            {data?.rows.map((u) => (
              <TR key={u.id}>
                <TD className="font-mono">{u.username}</TD>
                <TD>{u.full_name}</TD>
                <TD>{levelLabel(u)}</TD>
                <TD><StatusBadge u={u} /></TD>
                <TD className="hidden md:table-cell">{formatDateTime(u.last_login_at)}</TD>
                <TD className="no-print">
                  {manageable(u) && can('users', 'edit') && (
                    <div className="flex justify-end gap-1">
                      <Button size="sm" variant="ghost" title="Edit" aria-label={`Edit ${u.username}`} onClick={() => setEditing(u)}><Pencil className="h-4 w-4" /></Button>
                      {u.level === 'user' && (
                        <>
                          <Button size="sm" variant="ghost" title="Permission overrides" aria-label={`Permissions of ${u.username}`} onClick={() => setOverriding(u)}><ShieldCheck className="h-4 w-4" /></Button>
                          <Button size="sm" variant="ghost" title="Godown access" aria-label={`Godowns of ${u.username}`} onClick={() => setGodownUser(u)}><Warehouse className="h-4 w-4" /></Button>
                        </>
                      )}
                      <Button size="sm" variant="ghost" title="Reset password" aria-label={`Reset password of ${u.username}`} onClick={() => setResetting(u)}><KeyRound className="h-4 w-4" /></Button>
                      {u.is_locked && (
                        <Button size="sm" variant="outline" onClick={() => unlock.mutate(u)}><LockOpen className="h-4 w-4" /> Unlock</Button>
                      )}
                    </div>
                  )}
                </TD>
              </TR>
            ))}
          </TBody>
        </Table>
        <Pager page={list.page} pageSize={list.pageSize} total={data?.total ?? 0} onPage={list.setPage} />
      </Card>

      {creating && <CreateUserDialog roles={roles} onClose={() => setCreating(false)} />}
      {editing && <EditUserDialog user={editing} roles={roles} onClose={() => setEditing(null)} />}
      {resetting && <ResetPasswordDialog user={resetting} onClose={() => setResetting(null)} />}
      {overriding && <OverridesDialog user={overriding} onClose={() => setOverriding(null)} />}
      {godownUser && <GodownAccessDialog user={godownUser} onClose={() => setGodownUser(null)} />}
    </div>
  )
}

const createSchema = z.object({
  username: z.string().trim().regex(/^[a-zA-Z0-9._-]{3,30}$/, '3–30 letters, numbers, . _ -'),
  full_name: z.string().trim().min(2, 'Required'),
  role_id: z.string(),
  password: passwordRule,
})

function CreateUserDialog({ roles, onClose }: { roles: Role[]; onClose: () => void }) {
  const { shop, isSuperAdmin } = useAuth()
  const qc = useQueryClient()
  const { register, handleSubmit, formState } = useForm<z.infer<typeof createSchema>>({
    resolver: zodResolver(createSchema),
    defaultValues: { role_id: roles[0]?.id ?? '' },
  })
  const onSubmit = async (v: z.infer<typeof createSchema>) => {
    try {
      const isAdmin = v.role_id === '__shop_admin'
      await callFunction('admin-users', {
        action: 'create_user',
        shop_id: shop!.id,
        username: v.username,
        full_name: v.full_name,
        password: v.password,
        level: isAdmin ? 'shop_admin' : 'user',
        role_id: isAdmin ? null : v.role_id || null,
      })
      toast.success(`User ${v.username} created. They must change the password at first login.`)
      qc.invalidateQueries({ queryKey: ['users'] })
      onClose()
    } catch (e) {
      toast.error((e as Error).message)
    }
  }
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogTitle>New user</DialogTitle>
        <form onSubmit={handleSubmit(onSubmit)} className="space-y-3" noValidate>
          <div className="space-y-1"><Label htmlFor="username">Username</Label><Input id="username" autoComplete="off" {...register('username')} />
            {formState.errors.username && <p className="text-xs text-danger">{formState.errors.username.message}</p>}</div>
          <div className="space-y-1"><Label htmlFor="full_name">Full name</Label><Input id="full_name" {...register('full_name')} />
            {formState.errors.full_name && <p className="text-xs text-danger">{formState.errors.full_name.message}</p>}</div>
          <div className="space-y-1"><Label htmlFor="role_id">Role</Label>
            <NativeSelect id="role_id" {...register('role_id')}>
              {isSuperAdmin && <option value="__shop_admin">Shop Admin (all rights)</option>}
              {roles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </NativeSelect></div>
          <div className="space-y-1"><Label htmlFor="password">Temporary password</Label><Input id="password" autoComplete="off" {...register('password')} />
            {formState.errors.password && <p className="text-xs text-danger">{formState.errors.password.message}</p>}</div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
            <Button type="submit" disabled={formState.isSubmitting}>Create user</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function EditUserDialog({ user, roles, onClose }: { user: UserRow; roles: Role[]; onClose: () => void }) {
  const qc = useQueryClient()
  const [name, setName] = useState(user.full_name)
  const [roleId, setRoleId] = useState(user.role_id ?? '')
  const [active, setActive] = useState(user.is_active)
  const save = useMutation({
    mutationFn: async () =>
      unwrap(await supabase.rpc('admin_update_user', { p_user: user.id, p_full_name: name, p_role_id: roleId || null, p_is_active: active })),
    onSuccess: () => {
      toast.success('User updated')
      qc.invalidateQueries({ queryKey: ['users'] })
      onClose()
    },
    onError: (e) => toast.error((e as Error).message),
  })
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogTitle>Edit {user.username}</DialogTitle>
        <div className="space-y-3">
          <div className="space-y-1"><Label htmlFor="e_name">Full name</Label><Input id="e_name" value={name} onChange={(e) => setName(e.target.value)} /></div>
          {user.level === 'user' && (
            <div className="space-y-1"><Label htmlFor="e_role">Role</Label>
              <NativeSelect id="e_role" value={roleId} onChange={(e) => setRoleId(e.target.value)}>
                <option value="">No role</option>
                {roles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
              </NativeSelect></div>
          )}
          <label className="flex items-center gap-3 text-sm"><Switch checked={active} onCheckedChange={setActive} /> Account active</label>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={onClose}>Cancel</Button>
            <Button onClick={() => save.mutate()} disabled={save.isPending}>Save</Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}

function ResetPasswordDialog({ user, onClose }: { user: UserRow; onClose: () => void }) {
  const qc = useQueryClient()
  const { register, handleSubmit, formState } = useForm<{ password: string }>({
    resolver: zodResolver(z.object({ password: passwordRule })),
  })
  const onSubmit = async (v: { password: string }) => {
    try {
      await callFunction('admin-users', { action: 'reset_password', user_id: user.id, password: v.password })
      toast.success(`Password reset. ${user.username} must change it at next login.`)
      qc.invalidateQueries({ queryKey: ['users'] })
      onClose()
    } catch (e) {
      toast.error((e as Error).message)
    }
  }
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogTitle>Reset password for {user.username}</DialogTitle>
        <form onSubmit={handleSubmit(onSubmit)} className="space-y-3" noValidate>
          <div className="space-y-1"><Label htmlFor="r_pw">Temporary password</Label><Input id="r_pw" autoComplete="off" {...register('password')} />
            {formState.errors.password && <p className="text-xs text-danger">{formState.errors.password.message}</p>}</div>
          <p className="text-xs text-slate-500">This also unlocks the account. The user must set a new password at next login.</p>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
            <Button type="submit" disabled={formState.isSubmitting}>Reset password</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function OverridesDialog({ user, onClose }: { user: UserRow; onClose: () => void }) {
  const { data: interfaces = [] } = useInterfaces()
  const [roleKeys, setRoleKeys] = useState<Set<string> | null>(null)
  const [value, setValue] = useState<Set<string>>(new Set())
  const qc = useQueryClient()

  useEffect(() => {
    ;(async () => {
      const base = await fetchRoleKeys(user.role_id)
      const overrides = unwrap(await supabase.from('user_permission_overrides').select('interface_code, action, allowed').eq('user_id', user.id))
      const eff = new Set(base)
      for (const o of overrides ?? []) {
        const k = permKey(o.interface_code, o.action)
        if (o.allowed) eff.add(k)
        else eff.delete(k)
      }
      setRoleKeys(base)
      setValue(eff)
    })().catch((e) => toast.error((e as Error).message))
  }, [user])

  const save = useMutation({
    mutationFn: async () => {
      const overrides: { interface_code: string; action: string; allowed: boolean }[] = []
      for (const i of interfaces) {
        for (const a of i.actions) {
          const k = permKey(i.code, a)
          if (roleKeys!.has(k) !== value.has(k)) overrides.push({ interface_code: i.code, action: a, allowed: value.has(k) })
        }
      }
      unwrap(await supabase.rpc('set_user_overrides', { p_user: user.id, p_overrides: overrides }))
      return overrides.length
    },
    onSuccess: (n) => {
      toast.success(n ? `${n} override${n === 1 ? '' : 's'} saved` : 'Overrides cleared; user follows the role')
      qc.invalidateQueries({ queryKey: ['users'] })
      onClose()
    },
    onError: (e) => toast.error((e as Error).message),
  })

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-5xl">
        <DialogTitle>Permissions of {user.full_name}</DialogTitle>
        <p className="mb-3 text-sm text-slate-500">
          Starts from the role <b>{user.roles?.name ?? 'none'}</b>. Cells shaded amber differ from the role and are saved as personal overrides.
        </p>
        {roleKeys ? (
          <div className="max-h-[60vh] overflow-y-auto rounded border border-slate-200">
            <PermissionMatrix interfaces={interfaces} value={value} baseline={roleKeys} onChange={setValue} />
          </div>
        ) : (
          <p className="py-8 text-center text-slate-400">Loading…</p>
        )}
        <div className="mt-4 flex justify-between gap-2">
          <Button variant="outline" onClick={() => roleKeys && setValue(new Set(roleKeys))}>Reset to role</Button>
          <div className="flex gap-2">
            <Button variant="outline" onClick={onClose}>Cancel</Button>
            <Button onClick={() => save.mutate()} disabled={!roleKeys || save.isPending}>Save overrides</Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}

function GodownAccessDialog({ user, onClose }: { user: UserRow; onClose: () => void }) {
  const { data: godowns = [] } = useGodowns()
  const [selected, setSelected] = useState<Set<string> | null>(null)
  const [restricted, setRestricted] = useState(false)

  useEffect(() => {
    supabase.from('user_godowns').select('godown_id').eq('user_id', user.id).then(({ data, error }) => {
      if (error) return toast.error(error.message)
      setSelected(new Set((data ?? []).map((r) => r.godown_id)))
      setRestricted((data ?? []).length > 0)
    })
  }, [user])

  const save = useMutation({
    mutationFn: async () => {
      unwrap(await supabase.from('user_godowns').delete().eq('user_id', user.id))
      if (restricted && selected!.size) {
        unwrap(await supabase.from('user_godowns').insert([...selected!].map((g) => ({ user_id: user.id, shop_id: user.shop_id, godown_id: g }))))
      }
    },
    onSuccess: () => {
      toast.success(restricted ? 'Godown access saved' : `${user.username} can use all godowns`)
      onClose()
    },
    onError: (e) => toast.error((e as Error).message),
  })

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogTitle>Godown access for {user.full_name}</DialogTitle>
        {!selected ? (
          <p className="py-6 text-center text-slate-400">Loading…</p>
        ) : (
          <div className="space-y-3">
            <label className="flex items-center gap-3 text-sm"><Switch checked={restricted} onCheckedChange={setRestricted} /> Only allow selected godowns</label>
            {restricted && (
              <div className="space-y-2 rounded border border-slate-200 p-3">
                {godowns.length === 0 && <p className="text-sm text-slate-500">No godowns yet.</p>}
                {godowns.map((g) => (
                  <label key={g.id} className="flex items-center gap-2 text-sm">
                    <Checkbox
                      checked={selected.has(g.id)}
                      onCheckedChange={(c) => {
                        const next = new Set(selected)
                        if (c === true) next.add(g.id)
                        else next.delete(g.id)
                        setSelected(next)
                      }}
                    />
                    {g.code} – {g.name}
                  </label>
                ))}
              </div>
            )}
            <p className="text-xs text-slate-500">Without a restriction the user can work in every godown of the shop.</p>
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={onClose}>Cancel</Button>
              <Button disabled={save.isPending || (restricted && selected.size === 0)} onClick={() => save.mutate()}>Save</Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
