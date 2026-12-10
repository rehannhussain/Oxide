import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { toast } from 'sonner'
import { Plus, LogIn, Pencil } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { callFunction, unwrap } from '@/lib/api'
import { useAuth } from '@/features/auth/AuthProvider'
import type { Shop } from '@/features/auth/types'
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
import { passwordRule } from '@/features/auth/ChangePasswordForm'
import { formatDate } from '@/lib/utils'
import { useNavigate } from 'react-router-dom'

const code = z.string().trim().toUpperCase().regex(/^[A-Z0-9]{2,10}$/, '2–10 letters/numbers')

const shopSchema = z.object({
  code,
  name: z.string().trim().min(2, 'Required'),
  address: z.string().optional(),
  phone: z.string().optional(),
  ntn: z.string().optional(),
  strn: z.string().optional(),
  doc_prefix: code,
})
const createSchema = shopSchema.extend({
  admin_username: z.string().trim().regex(/^[a-zA-Z0-9._-]{3,30}$/, '3–30 letters, numbers, . _ -'),
  admin_name: z.string().trim().min(2, 'Required'),
  admin_password: passwordRule,
})
type CreateValues = z.infer<typeof createSchema>

const COLUMNS: ExportColumn<Shop>[] = [
  { header: 'Code', value: (s) => s.code },
  { header: 'Name', value: (s) => s.name },
  { header: 'Phone', value: (s) => s.phone },
  { header: 'NTN', value: (s) => s.ntn },
  { header: 'Prefix', value: (s) => s.doc_prefix },
  { header: 'Status', value: (s) => s.status },
  { header: 'Opened', value: (s) => formatDate(s.created_at) },
]

export function ShopsPage() {
  const list = useListState('name')
  const qc = useQueryClient()
  const { refresh } = useAuth()
  const navigate = useNavigate()
  const [creating, setCreating] = useState(false)
  const [editing, setEditing] = useState<Shop | null>(null)

  const query = (q = supabase.from('shops').select('*', { count: 'exact' })) => {
    if (list.debounced) q = q.or(`name.ilike.%${list.debounced}%,code.ilike.%${list.debounced}%`)
    return q.order(list.sort.field, { ascending: list.sort.asc })
  }

  const { data, isLoading } = useQuery({
    queryKey: ['shops', list.debounced, list.sort, list.page],
    queryFn: async () => {
      const res = await query().range(...list.range)
      if (res.error) throw new Error(res.error.message)
      return { rows: (res.data ?? []) as Shop[], total: res.count ?? 0 }
    },
  })

  const setStatus = useMutation({
    mutationFn: async (s: Shop) =>
      unwrap(await supabase.from('shops').update({ status: s.status === 'active' ? 'suspended' : 'active' }).eq('id', s.id)),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['shops'] })
      toast.success('Shop status updated')
    },
    onError: (e) => toast.error((e as Error).message),
  })

  const enter = async (s: Shop) => {
    const { error } = await supabase.rpc('switch_shop', { p_shop: s.id })
    if (error) return toast.error(error.message)
    await refresh()
    qc.invalidateQueries()
    navigate('/')
  }

  const allRows = async () => ((await query()).data ?? []) as Shop[]

  return (
    <div>
      <PageHeader
        title="Shops"
        description="Each shop is a separate business with its own users and data."
        actions={<Button onClick={() => setCreating(true)}><Plus className="h-4 w-4" /> Open new shop</Button>}
      />
      <Card>
        <div className="p-3 pb-0">
          <ListToolbar
            search={list.search}
            onSearch={list.setSearch}
            placeholder="Search by name or code"
            canExport
            canPrint
            onExcel={async () => exportExcel({ title: 'Shops', columns: COLUMNS, rows: await allRows(), fileName: 'shops' })}
            onPdf={async () => exportPdf({ title: 'Shops', columns: COLUMNS, rows: await allRows(), fileName: 'shops' })}
          />
        </div>
        <Table>
          <THead>
            <tr>
              <TH><SortHeader label="Code" field="code" sort={list.sort} onSort={list.toggleSort} /></TH>
              <TH><SortHeader label="Name" field="name" sort={list.sort} onSort={list.toggleSort} /></TH>
              <TH className="hidden md:table-cell">Phone</TH>
              <TH className="hidden md:table-cell">NTN</TH>
              <TH>Status</TH>
              <TH className="hidden sm:table-cell"><SortHeader label="Opened" field="created_at" sort={list.sort} onSort={list.toggleSort} /></TH>
              <TH className="no-print text-right">Actions</TH>
            </tr>
          </THead>
          <TBody>
            {isLoading && <TR><TD colSpan={7} className="py-6 text-center text-slate-400">Loading…</TD></TR>}
            {data?.rows.length === 0 && <TR><TD colSpan={7} className="py-6 text-center text-slate-400">No shops yet</TD></TR>}
            {data?.rows.map((s) => (
              <TR key={s.id}>
                <TD className="font-mono">{s.code}</TD>
                <TD className="font-medium">{s.name}</TD>
                <TD className="hidden md:table-cell">{s.phone}</TD>
                <TD className="hidden md:table-cell">{s.ntn}</TD>
                <TD><Badge variant={s.status === 'active' ? 'ok' : 'danger'}>{s.status === 'active' ? 'Active' : 'Suspended'}</Badge></TD>
                <TD className="hidden sm:table-cell">{formatDate(s.created_at)}</TD>
                <TD className="no-print">
                  <div className="flex justify-end gap-1">
                    <Button size="sm" variant="ghost" onClick={() => setEditing(s)} aria-label={`Edit ${s.name}`}><Pencil className="h-4 w-4" /></Button>
                    <Button size="sm" variant="outline" onClick={() => setStatus.mutate(s)}>
                      {s.status === 'active' ? 'Suspend' : 'Reactivate'}
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => enter(s)}><LogIn className="h-4 w-4" /> Enter</Button>
                  </div>
                </TD>
              </TR>
            ))}
          </TBody>
        </Table>
        <Pager page={list.page} pageSize={list.pageSize} total={data?.total ?? 0} onPage={list.setPage} />
      </Card>
      <CreateShopDialog open={creating} onClose={() => setCreating(false)} />
      {editing && <EditShopDialog shop={editing} onClose={() => setEditing(null)} />}
    </div>
  )
}

function Field({ id, label, error, children }: { id: string; label: string; error?: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1">
      <Label htmlFor={id}>{label}</Label>
      {children}
      {error && <p className="text-xs text-danger">{error}</p>}
    </div>
  )
}

function ShopFields({ register, errors, lockCode }: { register: any; errors: any; lockCode?: boolean }) {
  return (
    <div className="grid grid-cols-2 gap-3">
      <Field id="code" label="Shop code" error={errors.code?.message}><Input id="code" disabled={lockCode} {...register('code')} /></Field>
      <Field id="doc_prefix" label="Document prefix" error={errors.doc_prefix?.message}><Input id="doc_prefix" {...register('doc_prefix')} /></Field>
      <div className="col-span-2"><Field id="name" label="Shop name" error={errors.name?.message}><Input id="name" {...register('name')} /></Field></div>
      <div className="col-span-2"><Field id="address" label="Address"><Input id="address" {...register('address')} /></Field></div>
      <Field id="phone" label="Phone"><Input id="phone" {...register('phone')} /></Field>
      <Field id="ntn" label="NTN"><Input id="ntn" {...register('ntn')} /></Field>
      <Field id="strn" label="STRN"><Input id="strn" {...register('strn')} /></Field>
    </div>
  )
}

function CreateShopDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const qc = useQueryClient()
  const { register, handleSubmit, formState, reset } = useForm<CreateValues>({ resolver: zodResolver(createSchema) })
  const onSubmit = async (v: CreateValues) => {
    try {
      await callFunction('admin-users', {
        action: 'create_shop',
        shop: { code: v.code, name: v.name, address: v.address, phone: v.phone, ntn: v.ntn, strn: v.strn, doc_prefix: v.doc_prefix },
        admin: { username: v.admin_username, full_name: v.admin_name, password: v.admin_password },
      })
      toast.success(`Shop ${v.name} opened. ${v.admin_username} must change the password at first login.`)
      qc.invalidateQueries({ queryKey: ['shops'] })
      reset()
      onClose()
    } catch (e) {
      toast.error((e as Error).message)
    }
  }
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-xl">
        <DialogTitle>Open new shop</DialogTitle>
        <form onSubmit={handleSubmit(onSubmit)} className="space-y-5" noValidate>
          <ShopFields register={register} errors={formState.errors} />
          <div>
            <h3 className="mb-2 text-sm font-semibold text-slate-700">First Shop Admin</h3>
            <div className="grid grid-cols-2 gap-3">
              <Field id="admin_username" label="Username" error={formState.errors.admin_username?.message}><Input id="admin_username" {...register('admin_username')} /></Field>
              <Field id="admin_name" label="Full name" error={formState.errors.admin_name?.message}><Input id="admin_name" {...register('admin_name')} /></Field>
              <div className="col-span-2">
                <Field id="admin_password" label="Temporary password" error={formState.errors.admin_password?.message}>
                  <Input id="admin_password" type="text" autoComplete="off" {...register('admin_password')} />
                </Field>
              </div>
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
            <Button type="submit" disabled={formState.isSubmitting}>Open shop</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function EditShopDialog({ shop, onClose }: { shop: Shop; onClose: () => void }) {
  const qc = useQueryClient()
  const { register, handleSubmit, formState } = useForm<z.infer<typeof shopSchema>>({
    resolver: zodResolver(shopSchema),
    defaultValues: {
      code: shop.code, name: shop.name, address: shop.address ?? '', phone: shop.phone ?? '',
      ntn: shop.ntn ?? '', strn: shop.strn ?? '', doc_prefix: shop.doc_prefix,
    },
  })
  const onSubmit = async (v: z.infer<typeof shopSchema>) => {
    const { error } = await supabase.from('shops').update({
      name: v.name, address: v.address || null, phone: v.phone || null, ntn: v.ntn || null, strn: v.strn || null, doc_prefix: v.doc_prefix,
    }).eq('id', shop.id)
    if (error) return toast.error(error.message)
    toast.success('Shop updated')
    qc.invalidateQueries({ queryKey: ['shops'] })
    onClose()
  }
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-xl">
        <DialogTitle>Edit {shop.name}</DialogTitle>
        <form onSubmit={handleSubmit(onSubmit)} className="space-y-5" noValidate>
          <ShopFields register={register} errors={formState.errors} lockCode />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
            <Button type="submit" disabled={formState.isSubmitting}>Save</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
