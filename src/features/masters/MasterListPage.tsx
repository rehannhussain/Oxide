import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { Eye, Pencil, Plus, Trash2, Upload } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/features/auth/AuthProvider'
import { PageHeader } from '@/components/layout/AppShell'
import { ListToolbar, Pager, SortHeader } from '@/components/ListToolbar'
import { useListState } from '@/hooks/useListState'
import { exportExcel, exportPdf, type ExportColumn } from '@/lib/export'
import { Card } from '@/components/ui/card'
import { Table, TBody, TD, TH, THead, TR } from '@/components/ui/table'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { NativeSelect } from '@/components/ui/select'
import { friendlyDbError } from './errors'

type Row = { id: string; is_active?: boolean } & Record<string, unknown>

export interface Column<T> {
  header: string
  cell: (row: T) => React.ReactNode
  sortField?: string
  className?: string
}

export interface MasterConfig<T extends Row> {
  table: string
  iface: string
  title: string
  description?: string
  singular: string
  select: string
  defaultSort: string
  searchColumns: string[]
  searchPlaceholder?: string
  columns: Column<T>[]
  exportColumns: ExportColumn<T>[]
  /** Extra filter controls; they receive and set a free-form filter object. */
  filters?: (value: Record<string, string>, set: (v: Record<string, string>) => void) => React.ReactNode
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  applyFilters?: (q: any, value: Record<string, string>) => any
  /** Renders the create/edit form. `row` is null for a new record. */
  form: (props: { row: T | null; readOnly: boolean; onDone: () => void }) => React.ReactNode
  dialogClassName?: string
  /** Optional import button handler. */
  onImport?: () => void
}

export function useStatusFilter() {
  return {
    control: (value: Record<string, string>, set: (v: Record<string, string>) => void) => (
      <NativeSelect value={value.status ?? 'active'} onChange={(e) => set({ ...value, status: e.target.value })} className="w-36" aria-label="Filter by status">
        <option value="active">Active</option>
        <option value="inactive">Inactive</option>
        <option value="all">All</option>
      </NativeSelect>
    ),
  }
}

export function ActiveBadge({ active }: { active?: boolean }) {
  return active === false ? <Badge variant="neutral">Inactive</Badge> : <Badge variant="ok">Active</Badge>
}

export function MasterListPage<T extends Row>({ config }: { config: MasterConfig<T> }) {
  const { shop, can } = useAuth()
  const list = useListState(config.defaultSort)
  const [filters, setFilters] = useState<Record<string, string>>({ status: 'active' })
  const [editing, setEditing] = useState<{ row: T | null; readOnly: boolean } | null>(null)
  const [deleting, setDeleting] = useState<T | null>(null)
  const qc = useQueryClient()
  const status = useStatusFilter()

  const buildQuery = () => {
    let q = supabase.from(config.table).select(config.select, { count: 'exact' }).eq('shop_id', shop!.id)
    if (list.debounced) {
      const term = list.debounced.replace(/[%,()]/g, ' ')
      q = q.or(config.searchColumns.map((c) => `${c}.ilike.%${term}%`).join(','))
    }
    if (filters.status === 'active') q = q.eq('is_active', true)
    if (filters.status === 'inactive') q = q.eq('is_active', false)
    if (config.applyFilters) q = config.applyFilters(q, filters)
    return q.order(list.sort.field, { ascending: list.sort.asc })
  }

  const { data, isLoading, error } = useQuery({
    queryKey: [config.table, shop?.id, list.debounced, list.sort, list.page, filters],
    enabled: Boolean(shop),
    queryFn: async () => {
      const res = await buildQuery().range(...list.range)
      if (res.error) throw new Error(res.error.message)
      return { rows: (res.data ?? []) as unknown as T[], total: res.count ?? 0 }
    },
  })

  const remove = useMutation({
    mutationFn: async (row: T) => {
      const { error } = await supabase.from(config.table).delete().eq('id', row.id)
      if (error) throw new Error(friendlyDbError(error.message))
    },
    onSuccess: () => {
      toast.success(`${config.singular} deleted`)
      qc.invalidateQueries({ queryKey: [config.table] })
      setDeleting(null)
    },
    onError: (e) => {
      toast.error((e as Error).message)
      setDeleting(null)
    },
  })

  const allRows = async () => {
    const res = await buildQuery().limit(10000)
    return (res.data ?? []) as unknown as T[]
  }
  if (!shop) return null
  const colCount = config.columns.length + 1

  return (
    <div>
      <PageHeader
        title={config.title}
        description={config.description}
        actions={
          <>
            {config.onImport && can(config.iface, 'create') && can(config.iface, 'edit') && (
              <Button variant="outline" onClick={config.onImport}><Upload className="h-4 w-4" /> Import</Button>
            )}
            {can(config.iface, 'create') && (
              <Button onClick={() => setEditing({ row: null, readOnly: false })}><Plus className="h-4 w-4" /> New {config.singular.toLowerCase()}</Button>
            )}
          </>
        }
      />
      <Card>
        <div className="p-3 pb-0">
          <ListToolbar
            search={list.search}
            onSearch={list.setSearch}
            placeholder={config.searchPlaceholder ?? 'Search…'}
            filters={
              <>
                {config.filters?.(filters, (v) => { setFilters(v); list.setPage(0) })}
                {status.control(filters, (v) => { setFilters(v); list.setPage(0) })}
              </>
            }
            canExport={can(config.iface, 'export')}
            canPrint={can(config.iface, 'print')}
            onExcel={async () => exportExcel({ title: config.title, columns: config.exportColumns, rows: await allRows(), fileName: config.table })}
            onPdf={async () =>
              exportPdf({ title: config.title, shopName: shop.name, columns: config.exportColumns, rows: await allRows(), fileName: config.table })
            }
          />
        </div>
        <Table>
          <THead>
            <tr>
              {config.columns.map((c) => (
                <TH key={c.header} className={c.className}>
                  {c.sortField ? <SortHeader label={c.header} field={c.sortField} sort={list.sort} onSort={list.toggleSort} /> : c.header}
                </TH>
              ))}
              <TH className="no-print text-right">Actions</TH>
            </tr>
          </THead>
          <TBody>
            {isLoading && <TR><TD colSpan={colCount} className="py-6 text-center text-slate-400">Loading…</TD></TR>}
            {error && <TR><TD colSpan={colCount} className="py-6 text-center text-danger">{(error as Error).message}</TD></TR>}
            {data?.rows.length === 0 && <TR><TD colSpan={colCount} className="py-6 text-center text-slate-400">Nothing found</TD></TR>}
            {data?.rows.map((row) => (
              <TR key={row.id}>
                {config.columns.map((c) => (
                  <TD key={c.header} className={c.className}>{c.cell(row)}</TD>
                ))}
                <TD className="no-print">
                  <div className="flex justify-end gap-1">
                    {can(config.iface, 'edit') ? (
                      <Button size="sm" variant="ghost" aria-label="Edit" title="Edit" onClick={() => setEditing({ row, readOnly: false })}><Pencil className="h-4 w-4" /></Button>
                    ) : (
                      <Button size="sm" variant="ghost" aria-label="View" title="View" onClick={() => setEditing({ row, readOnly: true })}><Eye className="h-4 w-4" /></Button>
                    )}
                    {can(config.iface, 'delete') && (
                      <Button size="sm" variant="ghost" aria-label="Delete" title="Delete" onClick={() => setDeleting(row)}><Trash2 className="h-4 w-4 text-danger" /></Button>
                    )}
                  </div>
                </TD>
              </TR>
            ))}
          </TBody>
        </Table>
        <Pager page={list.page} pageSize={list.pageSize} total={data?.total ?? 0} onPage={list.setPage} />
      </Card>

      {editing && (
        <Dialog open onOpenChange={(o) => !o && setEditing(null)}>
          <DialogContent className={config.dialogClassName ?? 'max-w-xl'}>
            <DialogTitle>
              {editing.row ? (editing.readOnly ? config.singular : `Edit ${config.singular.toLowerCase()}`) : `New ${config.singular.toLowerCase()}`}
            </DialogTitle>
            {config.form({
              row: editing.row,
              readOnly: editing.readOnly,
              onDone: () => {
                qc.invalidateQueries({ queryKey: [config.table] })
                setEditing(null)
              },
            })}
          </DialogContent>
        </Dialog>
      )}

      {deleting && (
        <Dialog open onOpenChange={(o) => !o && setDeleting(null)}>
          <DialogContent className="max-w-sm">
            <DialogTitle>Delete {config.singular.toLowerCase()}?</DialogTitle>
            <p className="text-sm text-slate-600">This cannot be undone. Records already used in documents cannot be deleted; mark them inactive instead.</p>
            <div className="mt-5 flex justify-end gap-2">
              <Button variant="outline" onClick={() => setDeleting(null)}>Cancel</Button>
              <Button variant="destructive" disabled={remove.isPending} onClick={() => remove.mutate(deleting)}>Delete</Button>
            </div>
          </DialogContent>
        </Dialog>
      )}
    </div>
  )
}

/** Insert or update a master row; shows a toast. Returns the id, or null on failure. */
export async function saveRow(table: string, id: string | undefined, values: Record<string, unknown>, label: string): Promise<string | null> {
  const res = id
    ? await supabase.from(table).update(values).eq('id', id).select('id').single()
    : await supabase.from(table).insert(values).select('id').single()
  if (res.error) {
    toast.error(friendlyDbError(res.error.message))
    return null
  }
  toast.success(`${label} saved`)
  return res.data.id as string
}
