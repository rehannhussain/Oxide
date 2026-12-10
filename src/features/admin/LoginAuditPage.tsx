import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/features/auth/AuthProvider'
import { PageHeader } from '@/components/layout/AppShell'
import { ListToolbar, Pager } from '@/components/ListToolbar'
import { useListState } from '@/hooks/useListState'
import { exportExcel, exportPdf, type ExportColumn } from '@/lib/export'
import { Card } from '@/components/ui/card'
import { Table, TBody, TD, TH, THead, TR } from '@/components/ui/table'
import { Badge } from '@/components/ui/badge'
import { NativeSelect } from '@/components/ui/select'
import { formatDateTime } from '@/lib/utils'

interface Row {
  id: number
  username: string
  success: boolean
  reason: string | null
  ip: string | null
  user_agent: string | null
  created_at: string
}

const COLUMNS: ExportColumn<Row>[] = [
  { header: 'Date/time', value: (r) => formatDateTime(r.created_at) },
  { header: 'Username', value: (r) => r.username },
  { header: 'Result', value: (r) => (r.success ? 'Success' : 'Failed') },
  { header: 'Reason', value: (r) => r.reason },
  { header: 'IP', value: (r) => r.ip },
  { header: 'Browser', value: (r) => r.user_agent },
]

export function LoginAuditPage() {
  const { shop, can } = useAuth()
  const list = useListState('created_at')
  const [result, setResult] = useState('')

  const query = () => {
    let q = supabase.from('login_audit').select('*', { count: 'exact' }).eq('shop_id', shop!.id)
    if (list.debounced) q = q.ilike('username', `%${list.debounced}%`)
    if (result) q = q.eq('success', result === 'ok')
    return q.order('created_at', { ascending: false })
  }
  const { data, isLoading } = useQuery({
    queryKey: ['login_audit', shop?.id, list.debounced, result, list.page],
    enabled: Boolean(shop),
    queryFn: async () => {
      const res = await query().range(...list.range)
      if (res.error) throw new Error(res.error.message)
      return { rows: (res.data ?? []) as Row[], total: res.count ?? 0 }
    },
  })
  const allRows = async () => ((await query().limit(5000)).data ?? []) as Row[]
  if (!shop) return null

  return (
    <div>
      <PageHeader title="Login Audit" description="Every sign-in attempt for this shop" />
      <Card>
        <div className="p-3 pb-0">
          <ListToolbar
            search={list.search}
            onSearch={list.setSearch}
            placeholder="Search username"
            filters={
              <NativeSelect value={result} onChange={(e) => { setResult(e.target.value); list.setPage(0) }} className="w-36" aria-label="Filter by result">
                <option value="">All results</option>
                <option value="ok">Success</option>
                <option value="fail">Failed</option>
              </NativeSelect>
            }
            canExport={can('login_audit', 'export')}
            canPrint={can('login_audit', 'print')}
            onExcel={async () => exportExcel({ title: 'Login Audit', columns: COLUMNS, rows: await allRows(), fileName: 'login-audit' })}
            onPdf={async () => exportPdf({ title: 'Login Audit', shopName: shop.name, columns: COLUMNS, rows: await allRows(), fileName: 'login-audit' })}
          />
        </div>
        <Table>
          <THead><tr><TH>Date/time</TH><TH>Username</TH><TH>Result</TH><TH className="hidden sm:table-cell">Reason</TH><TH className="hidden md:table-cell">IP</TH><TH className="hidden lg:table-cell">Browser</TH></tr></THead>
          <TBody>
            {isLoading && <TR><TD colSpan={6} className="py-6 text-center text-slate-400">Loading…</TD></TR>}
            {data?.rows.map((r) => (
              <TR key={r.id}>
                <TD className="whitespace-nowrap">{formatDateTime(r.created_at)}</TD>
                <TD className="font-mono">{r.username}</TD>
                <TD><Badge variant={r.success ? 'ok' : 'danger'}>{r.success ? 'Success' : 'Failed'}</Badge></TD>
                <TD className="hidden sm:table-cell">{r.reason}</TD>
                <TD className="hidden md:table-cell">{r.ip}</TD>
                <TD className="hidden max-w-xs truncate lg:table-cell" title={r.user_agent ?? ''}>{r.user_agent}</TD>
              </TR>
            ))}
          </TBody>
        </Table>
        <Pager page={list.page} pageSize={list.pageSize} total={data?.total ?? 0} onPage={list.setPage} />
      </Card>
    </div>
  )
}
