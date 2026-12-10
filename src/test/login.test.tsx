import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { vi } from 'vitest'

const calls: unknown[][] = []
let loginImpl: (...a: unknown[]) => Promise<unknown> = async () => ({ mustChangePassword: false })
const login = (...a: unknown[]) => {
  calls.push(a)
  return loginImpl(...a)
}
vi.mock('@/features/auth/AuthProvider', () => ({
  useAuth: () => ({ login, profile: null, loading: false, logoutReason: null }),
}))
vi.mock('@/lib/supabase', () => ({ supabase: {} }))

import { LoginPage } from '@/pages/LoginPage'

describe('LoginPage', () => {
  beforeEach(() => {
    calls.length = 0
  })

  it('validates required fields', async () => {
    render(<MemoryRouter><LoginPage /></MemoryRouter>)
    await userEvent.click(screen.getByRole('button', { name: /sign in/i }))
    expect(await screen.findByText('Enter your username')).toBeInTheDocument()
    expect(calls).toHaveLength(0)
  })

  it('toggles password visibility', async () => {
    render(<MemoryRouter><LoginPage /></MemoryRouter>)
    const pw = screen.getByLabelText('Password')
    expect(pw).toHaveAttribute('type', 'password')
    await userEvent.click(screen.getByRole('button', { name: 'Show password' }))
    expect(pw).toHaveAttribute('type', 'text')
  })

  it('shows the server error (e.g. locked account)', async () => {
    loginImpl = () => Promise.reject(new Error('Your account is locked. Please ask your admin to unlock it.'))
    render(<MemoryRouter><LoginPage /></MemoryRouter>)
    await userEvent.type(screen.getByLabelText('Username'), 'ali')
    await userEvent.type(screen.getByLabelText('Password'), 'whatever1')
    await userEvent.click(screen.getByRole('button', { name: /sign in/i }))
    expect(await screen.findByRole('alert')).toHaveTextContent('locked')
    expect(calls[0]).toEqual(['ali', 'whatever1', true])
  })
})
