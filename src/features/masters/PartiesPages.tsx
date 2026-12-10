import { z } from 'zod'
import { useAuth } from '@/features/auth/AuthProvider'
import { NativeSelect } from '@/components/ui/select'
import { Badge } from '@/components/ui/badge'
import { formatAmount } from '@/lib/utils'
import { ActiveBadge, MasterListPage, saveRow, type MasterConfig } from './MasterListPage'
import { MasterForm, type FieldDef } from './MasterForm'
import { ImportDialog } from './ImportDialog'
import { useState } from 'react'

type Kind = 'suppliers' | 'customers'

export interface PartyRow {
  id: string
  code: string
  name: string
  customer_type?: 'walk_in' | 'regular' | 'wholesale'
  contact_person: string | null
  phone: string | null
  email: string | null
  address: string | null
  ntn: string | null
  strn: string | null
  opening_balance: number
  opening_balance_side: 'Dr' | 'Cr'
  payment_terms_days: number
  credit_limit: number
  is_active: boolean
}

const TYPE_LABEL = { walk_in: 'Walk-in', regular: 'Regular', wholesale: 'Wholesale' } as const

const money = z.coerce.number({ error: 'Enter a number' }).min(0, 'Cannot be negative').max(9_999_999_999_999)
const partySchema = z.object({
  code: z.string().trim().min(1, 'Code is required'),
  name: z.string().trim().min(1, 'Name is required'),
  customer_type: z.enum(['walk_in', 'regular', 'wholesale']).optional(),
  contact_person: z.string(),
  phone: z.string(),
  email: z.union([z.literal(''), z.string().trim().email('Not a valid email')]),
  address: z.string(),
  ntn: z.string(),
  strn: z.string(),
  opening_balance: money,
  opening_balance_side: z.enum(['Dr', 'Cr']),
  payment_terms_days: z.coerce.number().int('Whole days only').min(0).max(365, 'At most 365 days'),
  credit_limit: money,
  is_active: z.boolean(),
})
type PartyForm = z.infer<typeof partySchema>

function partyFields(kind: Kind): FieldDef<PartyForm>[] {
  const f: FieldDef<PartyForm>[] = [
    { name: 'code', label: 'Code' },
    { name: 'name', label: 'Name' },
  ]
  if (kind === 'customers') {
    f.push({ name: 'customer_type', label: 'Type', type: 'select', options: Object.entries(TYPE_LABEL).map(([value, label]) => ({ value, label })) })
  }
  f.push(
    { name: 'contact_person', label: 'Contact person' },
    { name: 'phone', label: 'Phone' },
    { name: 'email', label: 'Email', type: 'email' },
    { name: 'address', label: 'Address', type: 'textarea' },
    { name: 'ntn', label: 'NTN' },
    { name: 'strn', label: 'STRN' },
    { name: 'opening_balance', label: 'Opening balance', type: 'number' },
    { name: 'opening_balance_side', label: 'Opening balance is', type: 'select',
      options: [{ value: 'Dr', label: 'Dr (they owe us)' }, { value: 'Cr', label: 'Cr (we owe them)' }] },
    { name: 'payment_terms_days', label: 'Payment terms (days)', type: 'number', step: '1' },
    { name: 'credit_limit', label: 'Credit limit', type: 'number' },
    { name: 'is_active', label: 'Active', type: 'switch' },
  )
  return f
}

function PartyFormView({ kind, row, readOnly, onDone }: { kind: Kind; row: PartyRow | null; readOnly: boolean; onDone: () => void }) {
  const label = kind === 'suppliers' ? 'Supplier' : 'Customer'
  return (
    <MasterForm
      schema={partySchema}
      readOnly={readOnly}
      defaults={{
        code: row?.code ?? '', name: row?.name ?? '', customer_type: row?.customer_type ?? 'regular',
        contact_person: row?.contact_person ?? '', phone: row?.phone ?? '', email: row?.email ?? '', address: row?.address ?? '',
        ntn: row?.ntn ?? '', strn: row?.strn ?? '', opening_balance: row?.opening_balance ?? 0,
        opening_balance_side: row?.opening_balance_side ?? (kind === 'suppliers' ? 'Cr' : 'Dr'),
        payment_terms_days: row?.payment_terms_days ?? 0, credit_limit: row?.credit_limit ?? 0, is_active: row?.is_active ?? true,
      }}
      fields={partyFields(kind)}
      onCancel={onDone}
      onSubmit={async (v) => {
        const values: Record<string, unknown> = {
          ...v,
          contact_person: v.contact_person || null, phone: v.phone || null, email: v.email || null,
          address: v.address || null, ntn: v.ntn || null, strn: v.strn || null,
        }
        if (kind === 'suppliers') delete values.customer_type
        if (await saveRow(kind, row?.id, values, label)) onDone()
      }}
    />
  )
}

function usePartyConfig(kind: Kind, onImport: () => void): MasterConfig<PartyRow & Record<string, unknown>> {
  const currency = useAuth().settings?.currency ?? 'PKR'
  const isCustomer = kind === 'customers'
  const label = isCustomer ? 'Customer' : 'Supplier'
  return {
    table: kind, iface: kind, title: isCustomer ? 'Customers' : 'Suppliers', singular: label,
    select: '*', defaultSort: 'name', searchColumns: ['code', 'name', 'phone', 'contact_person'],
    searchPlaceholder: 'Search code, name, phone',
    columns: [
      { header: 'Code', cell: (r) => <span className="font-mono whitespace-nowrap">{r.code}</span>, sortField: 'code' },
      { header: 'Name', cell: (r) => <span className="font-medium">{r.name}</span>, sortField: 'name' },
      ...(isCustomer ? [{ header: 'Type', cell: (r: PartyRow) => <Badge variant="info">{TYPE_LABEL[r.customer_type ?? 'regular']}</Badge> }] : []),
      { header: 'Phone', cell: (r) => r.phone, className: 'hidden md:table-cell' },
      { header: 'Terms', cell: (r) => (r.payment_terms_days ? `${r.payment_terms_days} days` : 'Cash'), className: 'hidden lg:table-cell' },
      { header: 'Credit limit', cell: (r) => (r.credit_limit ? formatAmount(r.credit_limit, currency) : '—'), className: 'hidden lg:table-cell text-right', sortField: 'credit_limit' },
      { header: 'Opening', cell: (r) => (r.opening_balance ? `${formatAmount(r.opening_balance, currency)} ${r.opening_balance_side}` : '—'), className: 'hidden xl:table-cell text-right' },
      { header: 'Status', cell: (r) => <ActiveBadge active={r.is_active} /> },
    ],
    exportColumns: [
      { header: 'Code', value: (r) => r.code },
      { header: 'Name', value: (r) => r.name },
      ...(isCustomer ? [{ header: 'Type', value: (r: PartyRow) => TYPE_LABEL[r.customer_type ?? 'regular'] }] : []),
      { header: 'Contact', value: (r) => r.contact_person },
      { header: 'Phone', value: (r) => r.phone },
      { header: 'Email', value: (r) => r.email },
      { header: 'NTN', value: (r) => r.ntn },
      { header: 'Terms (days)', value: (r) => r.payment_terms_days },
      { header: 'Credit limit', value: (r) => r.credit_limit },
      { header: 'Opening', value: (r) => `${r.opening_balance} ${r.opening_balance_side}` },
    ],
    filters: isCustomer
      ? (v, set) => (
          <NativeSelect value={v.type ?? ''} onChange={(e) => set({ ...v, type: e.target.value })} className="w-40" aria-label="Filter by type">
            <option value="">All types</option>
            {Object.entries(TYPE_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </NativeSelect>
        )
      : undefined,
    applyFilters: isCustomer ? (q, v) => (v.type ? q.eq('customer_type', v.type) : q) : undefined,
    form: (p) => <PartyFormView kind={kind} {...p} />,
    dialogClassName: 'max-w-2xl',
    onImport,
  }
}

function PartiesPage({ kind }: { kind: Kind }) {
  const [importing, setImporting] = useState(false)
  const config = usePartyConfig(kind, () => setImporting(true))
  return (
    <>
      <MasterListPage config={config} />
      {importing && <ImportDialog kind={kind} onClose={() => setImporting(false)} />}
    </>
  )
}

export const SuppliersPage = () => <PartiesPage kind="suppliers" />
export const CustomersPage = () => <PartiesPage kind="customers" />
export { TYPE_LABEL }
