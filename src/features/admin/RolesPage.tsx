import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { Plus, Trash2 } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { unwrap } from '@/lib/api'
import { useAuth } from '@/features/auth/AuthProvider'
import { PageHeader } from '@/components/layout/AppShell'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { Badge } from '@/components/ui/badge'
import { Table, TBody, TD, TH, THead, TR } from '@/components/ui/table'
import { cn, formatDateTime } from '@/lib/utils'
import { PermissionMatrix } from './PermissionMatrix'
import { fetchRoleKeys, useInterfaces, useRoles, type Role } from './queries'
import * as Tabs from '@radix-ui/react-tabs'

export function RolesPage() {
  const { can } = useAuth()
  return (
    <div>
      <PageHeader title="Roles & Permissions" description="Roles are permission templates. Users get their role's rights plus any personal overrides." />
      <Tabs.Root defaultValue="roles">
        <Tabs.List className="no-print mb-4 inline-flex rounded-md border border-slate-200 bg-white p-1">
          <Tabs.Trigger value="roles" className="rounded px-3 py-1.5 text-sm data-[state=active]:bg-accent data-[state=active]:text-white">Roles</Tabs.Trigger>
          {can('roles', 'view') && (
            <Tabs.Trigger value="audit" className="rounded px-3 py-1.5 text-sm data-[state=active]:bg-accent data-[state=active]:text-white">Change history</Tabs.Trigger>
          )}
        </Tabs.List>
        <Tabs.Content value="roles"><RolesEditor /></Tabs.Content>
        <Tabs.Content value="audit"><PermissionAudit /></Tabs.Content>
      </Tabs.Root>
    </div>
  )
}

function RolesEditor() {
  const { can, shop } = useAuth()
  const { data: roles = [] } = useRoles()
  const { data: interfaces = [] } = useInterfaces()
  const [selected, setSelected] = useState<Role | null>(null)
  const [saved, setSaved] = useState<Set<string>>(new Set())
  const [value, setValue] = useState<Set<string>>(new Set())
  const [creating, setCreating] = useState(false)
  const qc = useQueryClient()
  const editable = can('roles', 'edit')

  useEffect(() => {
    if (!selected && roles.length) setSelected(roles[0])
  }, [roles, selected])

  useEffect(() => {
    if (!selected) return
    fetchRoleKeys(selected.id).then((k) => {
      setSaved(k)
      setValue(new Set(k))
    })
  }, [selected])

  const dirty = saved.size !== value.size || [...value].some((k) => !saved.has(k))

  const save = useMutation({
    mutationFn: async () => {
      const perms = [...value].map((k) => {
        const [interface_code, action] = k.split(':')
        return { interface_code, action }
      })
      unwrap(await supabase.rpc('set_role_permissions', { p_role: selected!.id, p_perms: perms }))
    },
    onSuccess: () => {
      setSaved(new Set(value))
      toast.success(`Permissions of ${selected!.name} saved`)
      qc.invalidateQueries({ queryKey: ['permission_audit'] })
    },
    onError: (e) => toast.error((e as Error).message),
  })

  const remove = useMutation({
    mutationFn: async (r: Role) => {
      const { count } = await supabase.from('profiles').select('id', { count: 'exact', head: true }).eq('role_id', r.id)
      if (count) throw new Error(`${count} user(s) still have this role. Move them to another role first.`)
      unwrap(await supabase.from('roles').delete().eq('id', r.id))
    },
    onSuccess: () => {
      setSelected(null)
      qc.invalidateQueries({ queryKey: ['roles', shop?.id] })
      toast.success('Role deleted')
    },
    onError: (e) => toast.error((e as Error).message),
  })

  return (
    <div className="grid gap-5 lg:grid-cols-[240px_1fr]">
      <Card>
        <CardHeader className="flex-row items-center justify-between">
          <CardTitle>Roles</CardTitle>
          {can('roles', 'create') && (
            <Button size="sm" variant="outline" onClick={() => setCreating(true)} aria-label="New role"><Plus className="h-4 w-4" /></Button>
          )}
        </CardHeader>
        <CardContent className="space-y-1">
          {roles.map((r) => (
            <button
              key={r.id}
              onClick={() => setSelected(r)}
              className={cn('flex w-full items-center justify-between rounded-md px-3 py-2 text-left text-sm hover:bg-slate-100', selected?.id === r.id && 'bg-blue-50 font-medium text-accent')}
            >
              {r.name}
              {r.is_predefined && <Badge variant="neutral">Default</Badge>}
            </button>
          ))}
        </CardContent>
      </Card>
      <Card>
        {selected && (
          <>
            <CardHeader className="flex-row flex-wrap items-start justify-between gap-3">
              <div>
                <CardTitle>{selected.name}</CardTitle>
                {selected.description && <p className="text-sm text-slate-500">{selected.description}</p>}
              </div>
              <div className="no-print flex gap-2">
                {can('roles', 'delete') && (
                  <Button variant="outline" size="sm" onClick={() => remove.mutate(selected)}><Trash2 className="h-4 w-4" /> Delete</Button>
                )}
                {editable && (
                  <>
                    <Button variant="outline" size="sm" disabled={!dirty} onClick={() => setValue(new Set(saved))}>Undo changes</Button>
                    <Button size="sm" disabled={!dirty || save.isPending} onClick={() => save.mutate()}>Save permissions</Button>
                  </>
                )}
              </div>
            </CardHeader>
            <CardContent>
              <div className="max-h-[65vh] overflow-y-auto rounded border border-slate-200">
                <PermissionMatrix interfaces={interfaces} value={value} baseline={saved} onChange={setValue} readOnly={!editable} />
              </div>
            </CardContent>
          </>
        )}
      </Card>
      {creating && <CreateRoleDialog onClose={() => setCreating(false)} onCreated={setSelected} />}
    </div>
  )
}

function CreateRoleDialog({ onClose, onCreated }: { onClose: () => void; onCreated: (r: Role) => void }) {
  const { shop } = useAuth()
  const qc = useQueryClient()
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const create = useMutation({
    mutationFn: async () =>
      unwrap(await supabase.from('roles').insert({ shop_id: shop!.id, name: name.trim(), description: description || null }).select().single()) as Role,
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ['roles', shop?.id] })
      onCreated(r)
      onClose()
    },
    onError: (e) => toast.error((e as Error).message.includes('duplicate') ? 'A role with that name already exists' : (e as Error).message),
  })
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogTitle>New role</DialogTitle>
        <div className="space-y-3">
          <div className="space-y-1"><Label htmlFor="rname">Name</Label><Input id="rname" value={name} onChange={(e) => setName(e.target.value)} /></div>
          <div className="space-y-1"><Label htmlFor="rdesc">Description</Label><Input id="rdesc" value={description} onChange={(e) => setDescription(e.target.value)} /></div>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={onClose}>Cancel</Button>
            <Button disabled={name.trim().length < 2 || create.isPending} onClick={() => create.mutate()}>Create</Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}

interface AuditRow {
  id: number
  changed_by: string | null
  target_table: string
  target_id: string
  operation: string
  old_data: Record<string, unknown> | null
  new_data: Record<string, unknown> | null
  created_at: string
}

function describe(a: AuditRow, roleNames: Map<string, string>) {
  const d = (a.new_data ?? a.old_data ?? {}) as Record<string, string>
  switch (a.target_table) {
    case 'role_permissions':
      return `${a.operation === 'INSERT' ? 'Granted' : 'Removed'} ${d.interface_code} / ${d.action} on role ${roleNames.get(d.role_id) ?? ''}`
    case 'user_permission_overrides':
      return `${a.operation === 'DELETE' ? 'Removed override' : d.allowed ? 'Override: allow' : 'Override: deny'} ${d.interface_code} / ${d.action}`
    case 'roles':
      return `${a.operation === 'INSERT' ? 'Created' : a.operation === 'DELETE' ? 'Deleted' : 'Edited'} role ${d.name}`
    case 'profiles':
      return `${a.operation === 'INSERT' ? 'Created user' : 'Changed user'} ${d.username}`
    default:
      return a.operation
  }
}

function PermissionAudit() {
  const { shop } = useAuth()
  const { data: roles = [] } = useRoles()
  const roleNames = new Map(roles.map((r) => [r.id, r.name]))
  const { data = [], isLoading } = useQuery({
    queryKey: ['permission_audit', shop?.id],
    enabled: Boolean(shop),
    queryFn: async () => {
      const rows = unwrap(await supabase.from('permission_audit').select('*').eq('shop_id', shop!.id).order('id', { ascending: false }).limit(200)) as AuditRow[]
      const ids = [...new Set(rows.map((r) => r.changed_by).filter(Boolean))] as string[]
      const { data: people } = ids.length ? await supabase.from('profiles').select('id, username').in('id', ids) : { data: [] }
      const names = new Map((people ?? []).map((p) => [p.id, p.username]))
      return rows.map((r) => ({ ...r, who: r.changed_by ? names.get(r.changed_by) ?? 'system owner' : 'system' }))
    },
  })
  return (
    <Card>
      <Table>
        <THead><tr><TH>When</TH><TH>Who</TH><TH>What</TH></tr></THead>
        <TBody>
          {isLoading && <TR><TD colSpan={3} className="py-6 text-center text-slate-400">Loading…</TD></TR>}
          {data.map((a) => (
            <TR key={a.id}>
              <TD className="whitespace-nowrap">{formatDateTime(a.created_at)}</TD>
              <TD>{a.who}</TD>
              <TD>{describe(a, roleNames)}</TD>
            </TR>
          ))}
        </TBody>
      </Table>
      <p className="px-3 py-2 text-xs text-slate-400">Latest 200 changes.</p>
    </Card>
  )
}
