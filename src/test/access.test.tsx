import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { vi } from 'vitest'
import { mockAuth } from './mockAuth'

let auth = mockAuth()
vi.mock('@/features/auth/AuthProvider', () => ({ useAuth: () => auth }))
vi.mock('@/lib/supabase', () => ({ supabase: {} }))

import { Sidebar } from '@/components/layout/Sidebar'
import { RequirePerm } from '@/features/auth/guards'

const wrap = (ui: React.ReactNode) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>{ui}</MemoryRouter>
    </QueryClientProvider>,
  )

describe('sidebar', () => {
  it('shows only interfaces the user can view', () => {
    auth = mockAuth({ permissions: { grn: { view: true }, items: { view: true }, users: { create: true } } })
    wrap(<Sidebar open onClose={() => {}} />)
    expect(screen.getByRole('link', { name: /GRN/ })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Items/ })).toBeInTheDocument()
    // Create without View does not show the screen.
    expect(screen.queryByRole('link', { name: /Users/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /Sales Invoice/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /Shops/ })).not.toBeInTheDocument()
  })

  it('shows the Shops screen to the Super Admin', () => {
    auth = mockAuth({ level: 'super_admin' })
    wrap(<Sidebar open onClose={() => {}} />)
    expect(screen.getByRole('link', { name: /Shops/ })).toBeInTheDocument()
  })
})

describe('RequirePerm', () => {
  it('shows Access Denied without the right', () => {
    auth = mockAuth({ permissions: { items: { view: true } } })
    wrap(<RequirePerm iface="users"><p>secret users</p></RequirePerm>)
    expect(screen.getByText('Access Denied')).toBeInTheDocument()
    expect(screen.queryByText('secret users')).not.toBeInTheDocument()
  })
  it('renders the screen with the right', () => {
    auth = mockAuth({ permissions: { users: { view: true } } })
    wrap(<RequirePerm iface="users"><p>secret users</p></RequirePerm>)
    expect(screen.getByText('secret users')).toBeInTheDocument()
  })
})
