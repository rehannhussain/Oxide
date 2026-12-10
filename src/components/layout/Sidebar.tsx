import { NavLink } from 'react-router-dom'
import { X } from 'lucide-react'
import { NAV, SUPER_ADMIN_NAV, type NavItem } from '@/lib/nav'
import { useAuth } from '@/features/auth/AuthProvider'
import { cn } from '@/lib/utils'

function Item({ item, onNavigate }: { item: NavItem; onNavigate?: () => void }) {
  const Icon = item.icon
  return (
    <NavLink
      to={item.path}
      onClick={onNavigate}
      className={({ isActive }) =>
        cn(
          'flex items-center gap-3 rounded-md px-3 py-2 text-sm text-slate-300 hover:bg-navy-800 hover:text-white',
          isActive && 'bg-accent text-white hover:bg-accent',
        )
      }
    >
      <Icon className="h-4 w-4 shrink-0" />
      <span className="truncate">{item.label}</span>
    </NavLink>
  )
}

export function Sidebar({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { can, isSuperAdmin, shop } = useAuth()

  return (
    <>
      {/* Backdrop on tablet/phone */}
      <div
        className={cn('fixed inset-0 z-30 bg-black/40 lg:hidden', open ? 'block' : 'hidden')}
        onClick={onClose}
        aria-hidden
      />
      <aside
        className={cn(
          'no-print fixed inset-y-0 left-0 z-40 flex w-64 flex-col bg-navy-900 transition-transform lg:static lg:translate-x-0',
          open ? 'translate-x-0' : '-translate-x-full',
        )}
        aria-label="Main navigation"
      >
        <div className="flex h-14 items-center justify-between border-b border-navy-700 px-4">
          <div>
            <div className="text-base font-bold text-white">ShopStock ERP</div>
            {shop && <div className="truncate text-xs text-slate-400">{shop.name}</div>}
          </div>
          <button className="rounded p-1 text-slate-300 hover:bg-navy-800 lg:hidden" onClick={onClose} aria-label="Close menu">
            <X className="h-5 w-5" />
          </button>
        </div>
        <nav className="flex-1 space-y-5 overflow-y-auto px-3 py-4">
          {isSuperAdmin && (
            <div>
              <div className="mb-1 px-3 text-[11px] font-semibold uppercase tracking-wider text-slate-500">System</div>
              {SUPER_ADMIN_NAV.map((i) => (
                <Item key={i.path} item={i} onNavigate={onClose} />
              ))}
            </div>
          )}
          {NAV.map((group) => {
            const items = group.items.filter((i) => can(i.iface, 'view'))
            if (!items.length) return null
            return (
              <div key={group.label}>
                <div className="mb-1 px-3 text-[11px] font-semibold uppercase tracking-wider text-slate-500">{group.label}</div>
                {items.map((i) => (
                  <Item key={i.path} item={i} onNavigate={onClose} />
                ))}
              </div>
            )
          })}
        </nav>
      </aside>
    </>
  )
}
