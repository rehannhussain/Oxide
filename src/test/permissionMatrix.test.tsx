import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { PermissionMatrix, type InterfaceRow } from '@/features/admin/PermissionMatrix'

const IFACES: InterfaceRow[] = [
  { code: 'grn', name: 'GRN', grp: 'Transactions', sort: 1, actions: ['view', 'create', 'post'] },
  { code: 'rpt', name: 'Current Stock', grp: 'Reports', sort: 2, actions: ['view', 'export'] },
]

function Harness({ onChange }: { onChange: (s: Set<string>) => void }) {
  const [v, setV] = useState(new Set<string>(['grn:view']))
  return <PermissionMatrix interfaces={IFACES} value={v} onChange={(n) => { setV(n); onChange(n) }} />
}

describe('PermissionMatrix', () => {
  it('toggles a single cell', async () => {
    let last = new Set<string>()
    render(<Harness onChange={(s) => (last = s)} />)
    await userEvent.click(screen.getByRole('checkbox', { name: 'GRN Post/Approve' }))
    expect([...last].sort()).toEqual(['grn:post', 'grn:view'])
  })

  it('row checkbox grants every applicable action', async () => {
    let last = new Set<string>()
    render(<Harness onChange={(s) => (last = s)} />)
    await userEvent.click(screen.getByRole('checkbox', { name: 'All rights on Current Stock' }))
    expect(last.has('rpt:view') && last.has('rpt:export')).toBe(true)
    expect(last.has('rpt:post')).toBe(false)
  })

  it('does not offer actions an interface does not have', () => {
    render(<Harness onChange={() => {}} />)
    expect(screen.queryByRole('checkbox', { name: 'Current Stock Post/Approve' })).not.toBeInTheDocument()
  })
})
