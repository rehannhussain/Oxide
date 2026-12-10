import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { AlertTriangle, Bell, Banknote, ClipboardCheck, PackageX, Truck, UserX } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { unwrap } from '@/lib/api'
import { useAuth } from '@/features/auth/AuthProvider'

export interface Alert { kind: string; severity: 'danger' | 'warn' | 'info'; title: string; detail: string; link: string; ref_date: string | null }

const ICONS: Record<string, React.ElementType> = {
  out_of_stock: PackageX, low_stock: PackageX, over_max: AlertTriangle, overdue_customer: UserX, overdue_supplier: UserX,
  cheque_due: Banknote, adjustment_pending: ClipboardCheck, transfer_in_transit: Truck,
}
export const GROUPS: [string, string[]][] = [
  ['Stock', ['out_of_stock', 'low_stock', 'over_max']],
  ['Approvals & transfers', ['adjustment_pending', 'transfer_in_transit']],
  ['Cheques', ['cheque_due']],
  ['Overdue', ['overdue_customer', 'overdue_supplier']],
]

/** Bell in the top bar: live alerts, refreshed every two minutes. */
export function AlertsBell() {
  const { shop } = useAuth()
  const { data } = useQuery({
    queryKey: ['my_alerts', shop?.id],
    enabled: Boolean(shop),
    refetchInterval: 120_000,
    queryFn: async () => unwrap(await supabase.rpc('my_alerts', {})) as Alert[],
  })
  const alerts = data ?? []
  const urgent = alerts.filter((a) => a.severity !== 'info').length
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger className="relative rounded p-2 text-slate-500 hover:bg-slate-100" aria-label={`Alerts (${alerts.length})`}>
        <Bell className="h-5 w-5" />
        {alerts.length > 0 && (
          <span data-testid="alert-count" className={`absolute -right-0.5 -top-0.5 min-w-5 rounded-full px-1 text-center text-[11px] font-semibold leading-5 text-white ${urgent ? 'bg-danger' : 'bg-accent'}`}>
            {alerts.length > 99 ? '99+' : alerts.length}
          </span>
        )}
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="end" sideOffset={6} className="z-50 max-h-[70vh] w-[22rem] max-w-[calc(100vw-1rem)] overflow-y-auto rounded-md border border-slate-200 bg-white p-1 shadow-lg">
          {alerts.length === 0 && <p className="px-3 py-6 text-center text-sm text-slate-400">No alerts. All clear.</p>}
          {GROUPS.map(([label, kinds]) => {
            const rows = alerts.filter((a) => kinds.includes(a.kind))
            if (!rows.length) return null
            return (
              <div key={label}>
                <DropdownMenu.Label className="px-3 pb-1 pt-2 text-xs font-semibold uppercase tracking-wide text-slate-500">{label} ({rows.length})</DropdownMenu.Label>
                {rows.slice(0, 15).map((a, i) => {
                  const Icon = ICONS[a.kind] ?? AlertTriangle
                  return (
                    <DropdownMenu.Item key={`${a.kind}-${i}`} asChild>
                      <Link to={a.link} className="flex gap-2.5 rounded px-3 py-2 text-sm outline-none hover:bg-slate-100 focus:bg-slate-100" data-testid="alert-item">
                        <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${a.severity === 'danger' ? 'text-danger' : a.severity === 'warn' ? 'text-amber-600' : 'text-accent'}`} aria-hidden />
                        <span className="min-w-0">
                          <span className="block truncate font-medium">{a.title}</span>
                          <span className="block text-xs text-slate-500">{a.detail}</span>
                        </span>
                      </Link>
                    </DropdownMenu.Item>
                  )
                })}
                {rows.length > 15 && <p className="px-3 pb-2 text-xs text-slate-500">and {rows.length - 15} more</p>}
              </div>
            )
          })}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}
