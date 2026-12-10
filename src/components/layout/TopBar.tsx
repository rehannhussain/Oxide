import { Link } from 'react-router-dom'
import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { Bell, ChevronDown, LogOut, Menu, Mic, UserRound } from 'lucide-react'
import { useAuth } from '@/features/auth/AuthProvider'
import { ShopSwitcher } from '@/features/admin/ShopSwitcher'
import { Button } from '@/components/ui/button'

const LEVEL_LABEL = { super_admin: 'Super Admin', shop_admin: 'Shop Admin', user: '' } as const

export function TopBar({ onMenu }: { onMenu: () => void }) {
  const { profile, roleName, logout, isSuperAdmin } = useAuth()
  if (!profile) return null
  const roleLabel = LEVEL_LABEL[profile.level] || roleName || 'User'

  return (
    <header className="no-print sticky top-0 z-20 flex h-14 items-center gap-3 border-b border-slate-200 bg-white px-4">
      <button className="rounded p-1.5 hover:bg-slate-100 lg:hidden" onClick={onMenu} aria-label="Open menu">
        <Menu className="h-5 w-5" />
      </button>
      {isSuperAdmin && <ShopSwitcher />}
      <div className="flex-1" />
      {/* The voice assistant panel arrives in Phase 7. */}
      <Button variant="outline" size="sm" disabled title="Voice assistant arrives in Phase 7">
        <Mic className="h-4 w-4" /> Ask
      </Button>
      <button className="relative rounded p-2 text-slate-500 hover:bg-slate-100" aria-label="Notifications" title="Low-stock alerts arrive in Phase 6">
        <Bell className="h-5 w-5" />
      </button>
      <DropdownMenu.Root>
        <DropdownMenu.Trigger className="flex items-center gap-2 rounded-md px-2 py-1 hover:bg-slate-100" aria-label="User menu">
          <span className="flex h-8 w-8 items-center justify-center rounded-full bg-accent text-sm font-semibold text-white">
            {profile.full_name.slice(0, 1).toUpperCase()}
          </span>
          <span className="hidden text-left sm:block">
            <span className="block text-sm font-medium leading-tight">{profile.full_name}</span>
            <span className="block text-xs leading-tight text-slate-500">{roleLabel}</span>
          </span>
          <ChevronDown className="h-4 w-4 text-slate-400" />
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content align="end" sideOffset={6} className="z-50 min-w-48 rounded-md border border-slate-200 bg-white p-1 shadow-lg">
            <DropdownMenu.Item asChild>
              <Link to="/profile" className="flex items-center gap-2 rounded px-3 py-2 text-sm outline-none hover:bg-slate-100">
                <UserRound className="h-4 w-4" /> My profile
              </Link>
            </DropdownMenu.Item>
            <DropdownMenu.Separator className="my-1 h-px bg-slate-200" />
            <DropdownMenu.Item
              onSelect={() => logout()}
              className="flex cursor-pointer items-center gap-2 rounded px-3 py-2 text-sm text-danger outline-none hover:bg-red-50"
            >
              <LogOut className="h-4 w-4" /> Logout
            </DropdownMenu.Item>
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
    </header>
  )
}
