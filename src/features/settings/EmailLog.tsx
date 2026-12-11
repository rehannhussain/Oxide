import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { Send } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { callFunction, unwrap } from '@/lib/api'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'

interface LogRow { id: string; created_at: string; sent_to: string | null; status: 'sent' | 'skipped' | 'failed'; items: number; detail: string | null }

const when = (s: string) => new Date(s).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })

/** Last low-stock emails, and a button to send today's now (uses the saved settings). */
export function EmailLog({ shopId, canSend }: { shopId: string; canSend: boolean }) {
  const qc = useQueryClient()
  const [busy, setBusy] = useState(false)
  const { data = [] } = useQuery({
    queryKey: ['email_log', shopId],
    queryFn: async () => unwrap(await supabase.from('email_log').select('id, created_at, sent_to, status, items, detail')
      .eq('shop_id', shopId).order('created_at', { ascending: false }).limit(5)) as LogRow[],
  })
  const send = async () => {
    setBusy(true)
    try {
      const res = await callFunction<{ results: { status: string; items: number; detail: string | null }[] }>('low-stock-email', {})
      const r = res.results[0]
      if (r?.status === 'sent') toast.success(`Low-stock email sent (${r.items} items)`)
      else toast.warning(r?.detail ?? 'Nothing was sent')
      qc.invalidateQueries({ queryKey: ['email_log', shopId] })
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="space-y-2 sm:col-span-2" data-testid="email-log">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-medium text-slate-700">Recent low-stock emails</p>
        {canSend && (
          <Button type="button" size="sm" variant="outline" onClick={send} disabled={busy}>
            <Send className="h-4 w-4" /> Send now
          </Button>
        )}
      </div>
      {!data.length && <p className="text-sm text-slate-400">None yet. The email goes out every day at 8:00 AM Pakistan time.</p>}
      <ul className="divide-y divide-slate-100 text-sm">
        {data.map((r) => (
          <li key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-0.5 py-1.5">
            <span className="w-28 shrink-0 text-slate-500 tabular-nums">{when(r.created_at)}</span>
            <Badge variant={r.status === 'sent' ? 'ok' : r.status === 'failed' ? 'danger' : 'neutral'}>{r.status === 'sent' ? 'Sent' : r.status === 'failed' ? 'Failed' : 'Not sent'}</Badge>
            <span className="text-slate-700">{r.items} items{r.sent_to ? ` to ${r.sent_to}` : ''}</span>
            {r.detail && <span className="basis-full text-xs text-slate-500">{r.detail}</span>}
          </li>
        ))}
      </ul>
    </div>
  )
}
