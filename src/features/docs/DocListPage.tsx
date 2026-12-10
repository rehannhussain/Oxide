import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link, useNavigate } from 'react-router-dom'
import { Plus } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/features/auth/AuthProvider'
import { PageHeader } from '@/components/layout/AppShell'
import { ListToolbar, Pager, SortHeader } from '@/components/ListToolbar'
import { useListState } from '@/hooks/useListState'
import { exportExcel, exportPdf, type ExportColumn } from '@/lib/export'
import { Card } from '@/components/ui/card'
import { Table, TBody, TD, TH, THead, TR } from '@/components/ui/table'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { NativeSelect } from '@/components/ui/select'
import type { Column } from '@/features/masters/MasterListPage'

export interface DocListConfig<T> {
  table: string
  iface: string
  title: string
  description?: string
  newLabel: string
  basePath: string
  select: string
  /** Columns searched with ilike (on the main table). */
  searchColumns: string[]
  searchPlaceholder?: string
  columns: Column<T>[]
  exportColumns: ExportColumn<T>[]
}

/** List of transaction documents with status and date filters; rows open the document page. */
export function DocListPage<T extends { id: string }>({ config }: { config: DocListConfig<T> }) {
  const { shop, can } = useAuth()
  const navigate = useNavigate()
  const list = useListState('doc_date')
  const [status, setStatus] = useState('all')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')

  const buildQuery = () => {
    let q = supabase.from(config.table).select(config.select, { count: 'exact' }).eq('shop_id', shop!.id)
    if (list.debounced) {
      const term = list.debounced.replace(/[%,()]/g, ' ')
      q = q.or(config.searchColumns.map((c) => `${c}.ilike.%${term}%`).join(','))
    }
    if (status !== 'all') q = q.eq('status', status)
    if (from) q = q.gte('doc_date', from)
    if (to) q = q.lte('doc_date', to)
    // Newest first by default.
    const asc = list.sort.field === 'doc_date' ? !list.sort.asc : list.sort.asc
    return q.order(list.sort.field, { ascending: asc }).order('doc_no', { ascending: asc })
  }

  const { data, isLoading, error } = useQuery({
    queryKey: [config.table, shop?.id, list.debounced, list.sort, list.page, status, from, to],
    enabled: Boolean(shop),
    queryFn: async () => {
      const res = await buildQuery().range(...list.range)
      if (res.error) throw new Error(res.error.message)
      return { rows: (res.data ?? []) as unknown as T[], total: res.count ?? 0 }
    },
  })
  const allRows = async () => ((await buildQuery().limit(10000)).data ?? []) as unknown as T[]
  if (!shop) return null
  const colCount = config.columns.length

  return (
    <div>
      <PageHeader
        title={config.title}
        description={config.description}
        actions={can(config.iface, 'create') && (
          <Button asChild><Link to={`${config.basePath}/new`}><Plus className="h-4 w-4" /> {config.newLabel}</Link></Button>
        )}
      />
      <Card>
        <div className="p-3 pb-0">
          <ListToolbar
            search={list.search}
            onSearch={list.setSearch}
            placeholder={config.searchPlaceholder ?? 'Search…'}
            filters={
              <>
                <NativeSelect value={status} onChange={(e) => { setStatus(e.target.value); list.setPage(0) }} className="w-32" aria-label="Status">
                  <option value="all">All status</option>
                  <option value="draft">Draft</option>
                  <option value="posted">Posted</option>
                  <option value="cancelled">Cancelled</option>
                </NativeSelect>
                <Input type="date" value={from} onChange={(e) => { setFrom(e.target.value); list.setPage(0) }} className="w-38" aria-label="From date" />
                <Input type="date" value={to} onChange={(e) => { setTo(e.target.value); list.setPage(0) }} className="w-38" aria-label="To date" />
              </>
            }
            canExport={can(config.iface, 'export')}
            canPrint={can(config.iface, 'print')}
            onExcel={async () => exportExcel({ title: config.title, columns: config.exportColumns, rows: await allRows(), fileName: config.table })}
            onPdf={async () => exportPdf({ title: config.title, shopName: shop.name, columns: config.exportColumns, rows: await allRows(), fileName: config.table })}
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
            </tr>
          </THead>
          <TBody>
            {isLoading && <TR><TD colSpan={colCount} className="py-6 text-center text-slate-400">Loading…</TD></TR>}
            {error && <TR><TD colSpan={colCount} className="py-6 text-center text-danger">{(error as Error).message}</TD></TR>}
            {data?.rows.length === 0 && <TR><TD colSpan={colCount} className="py-6 text-center text-slate-400">Nothing found</TD></TR>}
            {data?.rows.map((row) => (
              <TR key={row.id} className="cursor-pointer hover:bg-slate-50" onClick={() => navigate(`${config.basePath}/${row.id}`)}>
                {config.columns.map((c) => <TD key={c.header} className={c.className}>{c.cell(row)}</TD>)}
              </TR>
            ))}
          </TBody>
        </Table>
        <Pager page={list.page} pageSize={list.pageSize} total={data?.total ?? 0} onPage={list.setPage} />
      </Card>
    </div>
  )
}
