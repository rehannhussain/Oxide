import { useState } from 'react'
import { Link } from 'react-router-dom'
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
import { draftPath } from '@/features/assistant/screens'

interface Row {
  id: string
  created_at: string
  lang: string | null
  transcript: string
  reply: string | null
  tools: { name: string; status: string }[]
  result: 'ok' | 'need_info' | 'refused' | 'error' | 'busy'
  latency_ms: number | null
  model: string | null
  draft_doc_type: string | null
  draft_id: string | null
  user: { username: string } | null
}

const RESULT: Record<Row['result'], { label: string; variant: 'ok' | 'warn' | 'danger' | 'neutral' | 'info' }> = {
  ok: { label: 'Answered', variant: 'ok' },
  need_info: { label: 'Asked back', variant: 'info' },
  refused: { label: 'Refused', variant: 'warn' },
  error: { label: 'Error', variant: 'danger' },
  busy: { label: 'Busy', variant: 'neutral' },
}
const toolList = (r: Row) => r.tools.map((t) => `${t.name} (${t.status})`).join(', ')

const COLUMNS: ExportColumn<Row>[] = [
  { header: 'Date/time', value: (r) => formatDateTime(r.created_at) },
  { header: 'User', value: (r) => r.user?.username ?? '' },
  { header: 'Said', value: (r) => r.transcript },
  { header: 'Reply', value: (r) => r.reply },
  { header: 'Tools', value: toolList },
  { header: 'Result', value: (r) => RESULT[r.result].label },
  { header: 'Time (ms)', value: (r) => r.latency_ms },
  { header: 'Model', value: (r) => r.model },
]

/** Every assistant request of the shop: what was said, which tools ran, and the outcome. */
export function AssistantLogPage() {
  const { shop, can } = useAuth()
  const list = useListState('created_at')
  const [result, setResult] = useState('')

  const query = () => {
    let q = supabase.from('assistant_log')
      .select('*, user:profiles!assistant_log_user_id_fkey(username)', { count: 'exact' })
      .eq('shop_id', shop!.id)
    if (list.debounced) q = q.ilike('transcript', `%${list.debounced}%`)
    if (result) q = q.eq('result', result)
    return q.order('created_at', { ascending: false })
  }
  const { data, isLoading, error } = useQuery({
    queryKey: ['assistant_log', shop?.id, list.debounced, result, list.page],
    enabled: Boolean(shop),
    queryFn: async () => {
      const res = await query().range(...list.range)
      if (res.error) throw new Error(res.error.message)
      return { rows: (res.data ?? []) as unknown as Row[], total: res.count ?? 0 }
    },
  })
  const allRows = async () => ((await query().limit(5000)).data ?? []) as unknown as Row[]
  if (!shop) return null

  return (
    <div>
      <PageHeader title="Assistant Log" description="What was asked of the assistant in this shop, the tools it used and the result" />
      <Card>
        <div className="p-3 pb-0">
          <ListToolbar
            search={list.search}
            onSearch={list.setSearch}
            placeholder="Search what was said"
            filters={
              <NativeSelect value={result} onChange={(e) => { setResult(e.target.value); list.setPage(0) }} className="w-40" aria-label="Filter by result">
                <option value="">All results</option>
                {Object.entries(RESULT).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
              </NativeSelect>
            }
            canExport={can('assistant_log', 'export')}
            canPrint={can('assistant_log', 'print')}
            onExcel={async () => exportExcel({ title: 'Assistant Log', columns: COLUMNS, rows: await allRows(), fileName: 'assistant-log' })}
            onPdf={async () => exportPdf({ title: 'Assistant Log', shopName: shop.name, columns: COLUMNS, rows: await allRows(), fileName: 'assistant-log' })}
          />
        </div>
        <Table>
          <THead>
            <tr>
              <TH>Date/time</TH><TH>User</TH><TH>Said</TH><TH className="hidden lg:table-cell">Reply</TH>
              <TH className="hidden md:table-cell">Tools</TH><TH>Result</TH><TH className="hidden sm:table-cell text-right">Time</TH><TH className="hidden xl:table-cell">Model</TH>
            </tr>
          </THead>
          <TBody>
            {isLoading && <TR><TD colSpan={8} className="py-6 text-center text-slate-400">Loading…</TD></TR>}
            {error && <TR><TD colSpan={8} className="py-6 text-center text-danger">{(error as Error).message}</TD></TR>}
            {data?.rows.length === 0 && <TR><TD colSpan={8} className="py-6 text-center text-slate-400">No assistant requests yet</TD></TR>}
            {data?.rows.map((r) => (
              <TR key={r.id}>
                <TD className="whitespace-nowrap">{formatDateTime(r.created_at)}</TD>
                <TD className="font-mono">{r.user?.username}</TD>
                <TD dir="auto" className="max-w-56">{r.transcript}</TD>
                <TD dir="auto" className="hidden max-w-72 text-slate-600 lg:table-cell">
                  {r.reply}
                  {r.draft_id && r.draft_doc_type && (
                    <Link to={draftPath(r.draft_doc_type, r.draft_id)} className="ml-1 text-accent underline">Open draft</Link>
                  )}
                </TD>
                <TD className="hidden max-w-48 font-mono text-xs text-slate-500 md:table-cell">{toolList(r)}</TD>
                <TD><Badge variant={RESULT[r.result].variant}>{RESULT[r.result].label}</Badge></TD>
                <TD className="hidden whitespace-nowrap text-right tabular-nums sm:table-cell">{r.latency_ms == null ? '' : r.latency_ms < 1000 ? `${r.latency_ms} ms` : `${(r.latency_ms / 1000).toFixed(1)} s`}</TD>
                <TD className="hidden font-mono text-xs xl:table-cell">{r.model}</TD>
              </TR>
            ))}
          </TBody>
        </Table>
        <Pager page={list.page} pageSize={list.pageSize} total={data?.total ?? 0} onPage={list.setPage} />
      </Card>
    </div>
  )
}
