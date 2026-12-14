import { z } from 'zod'
import { useAuth } from '@/features/auth/AuthProvider'
import { NativeSelect } from '@/components/ui/select'
import { ActiveBadge, MasterListPage, saveRow, type MasterConfig } from './MasterListPage'
import { MasterForm } from './MasterForm'
import { useCategories, useGodowns } from './lookups'

const req = (label: string) => z.string().trim().min(1, `${label} is required`)

// ------------------------------------------------------------------ Categories
type CategoryRow = { id: string; name: string; parent_id: string | null; is_active: boolean }
const categorySchema = z.object({ name: req('Name'), parent_id: z.string(), is_active: z.boolean() })

function CategoryForm({ row, readOnly, onDone }: { row: CategoryRow | null; readOnly: boolean; onDone: () => void }) {
  const { data: cats = [] } = useCategories()
  const parents = cats.filter((c) => c.parent_id === null && c.id !== row?.id)
  return (
    <MasterForm
      schema={categorySchema}
      readOnly={readOnly}
      defaults={{ name: row?.name ?? '', parent_id: row?.parent_id ?? '', is_active: row?.is_active ?? true }}
      fields={[
        { name: 'name', label: 'Name', span: 2 },
        { name: 'parent_id', label: 'Parent category', type: 'select', span: 2,
          options: [{ value: '', label: '— None (top-level category) —' }, ...parents.map((p) => ({ value: p.id, label: p.name }))] },
        { name: 'is_active', label: 'Active', type: 'switch' },
      ]}
      onCancel={onDone}
      onSubmit={async (v) => {
        if (await saveRow('categories', row?.id, { name: v.name, parent_id: v.parent_id || null, is_active: v.is_active }, 'Category')) onDone()
      }}
    />
  )
}

export function CategoriesPage() {
  const { data: cats = [] } = useCategories()
  // Parent names come from the category list: PostgREST can't embed this
  // self-referencing composite FK (parent_id, shop_id) -> (id, shop_id).
  const parentName = (r: CategoryRow) => (r.parent_id ? cats.find((c) => c.id === r.parent_id)?.name : undefined)
  const config: MasterConfig<CategoryRow> = {
    table: 'categories', iface: 'categories', title: 'Categories', singular: 'Category',
    description: 'Top-level categories and their sub-categories',
    select: 'id, name, parent_id, is_active', defaultSort: 'name', searchColumns: ['name'],
    columns: [
      { header: 'Name', cell: (r) => <span className="font-medium">{r.name}</span>, sortField: 'name' },
      { header: 'Parent', cell: (r) => parentName(r) ?? <span className="text-slate-400">Top level</span> },
      { header: 'Status', cell: (r) => <ActiveBadge active={r.is_active} /> },
    ],
    exportColumns: [
      { header: 'Name', value: (r) => r.name },
      { header: 'Parent', value: (r) => parentName(r) },
      { header: 'Active', value: (r) => (r.is_active ? 'Yes' : 'No') },
    ],
    filters: (v, set) => (
      <NativeSelect value={v.parent ?? ''} onChange={(e) => set({ ...v, parent: e.target.value })} className="w-48" aria-label="Filter by parent">
        <option value="">All levels</option>
        <option value="__top">Top-level only</option>
        {cats.filter((c) => !c.parent_id).map((c) => <option key={c.id} value={c.id}>Under {c.name}</option>)}
      </NativeSelect>
    ),
    applyFilters: (q, v) => (v.parent === '__top' ? q.is('parent_id', null) : v.parent ? q.eq('parent_id', v.parent) : q),
    form: (p) => <CategoryForm {...p} />,
  }
  return <MasterListPage config={config} />
}

// ------------------------------------------------------------------ UoM
type UomRow = { id: string; code: string; name: string; is_active: boolean }
const uomSchema = z.object({ code: req('Code'), name: req('Name'), is_active: z.boolean() })

export function UomsPage() {
  const config: MasterConfig<UomRow> = {
    table: 'uoms', iface: 'uoms', title: 'Units of Measure', singular: 'Unit',
    select: 'id, code, name, is_active', defaultSort: 'code', searchColumns: ['code', 'name'],
    columns: [
      { header: 'Code', cell: (r) => <span className="font-mono whitespace-nowrap">{r.code}</span>, sortField: 'code' },
      { header: 'Name', cell: (r) => r.name, sortField: 'name' },
      { header: 'Status', cell: (r) => <ActiveBadge active={r.is_active} /> },
    ],
    exportColumns: [{ header: 'Code', value: (r) => r.code }, { header: 'Name', value: (r) => r.name }],
    form: ({ row, readOnly, onDone }) => (
      <MasterForm
        schema={uomSchema}
        readOnly={readOnly}
        defaults={{ code: row?.code ?? '', name: row?.name ?? '', is_active: row?.is_active ?? true }}
        fields={[
          { name: 'code', label: 'Code', placeholder: 'PCS, BOX, KG, LTR, SET' },
          { name: 'name', label: 'Name', placeholder: 'Pieces' },
          { name: 'is_active', label: 'Active', type: 'switch' },
        ]}
        onCancel={onDone}
        onSubmit={async (v) => {
          if (await saveRow('uoms', row?.id, { ...v, code: v.code.toUpperCase() }, 'Unit')) onDone()
        }}
      />
    ),
  }
  return <MasterListPage config={config} />
}

// ------------------------------------------------------------------ Godowns
type GodownRow = { id: string; code: string; name: string; address: string | null; is_active: boolean; sub_locations: { count: number }[] }
const godownSchema = z.object({ code: req('Code'), name: req('Name'), address: z.string(), is_active: z.boolean() })

export function GodownsPage() {
  const config: MasterConfig<GodownRow> = {
    table: 'godowns', iface: 'godowns', title: 'Godowns', singular: 'Godown', description: 'Warehouses of this shop',
    select: 'id, code, name, address, is_active, sub_locations(count)', defaultSort: 'code', searchColumns: ['code', 'name'],
    columns: [
      { header: 'Code', cell: (r) => <span className="font-mono whitespace-nowrap">{r.code}</span>, sortField: 'code' },
      { header: 'Name', cell: (r) => <span className="font-medium">{r.name}</span>, sortField: 'name' },
      { header: 'Address', cell: (r) => r.address, className: 'hidden md:table-cell' },
      { header: 'Locations', cell: (r) => r.sub_locations?.[0]?.count ?? 0 },
      { header: 'Status', cell: (r) => <ActiveBadge active={r.is_active} /> },
    ],
    exportColumns: [
      { header: 'Code', value: (r) => r.code }, { header: 'Name', value: (r) => r.name },
      { header: 'Address', value: (r) => r.address }, { header: 'Locations', value: (r) => r.sub_locations?.[0]?.count ?? 0 },
    ],
    form: ({ row, readOnly, onDone }) => (
      <MasterForm
        schema={godownSchema}
        readOnly={readOnly}
        defaults={{ code: row?.code ?? '', name: row?.name ?? '', address: row?.address ?? '', is_active: row?.is_active ?? true }}
        fields={[
          { name: 'code', label: 'Code', placeholder: 'G1' },
          { name: 'name', label: 'Name', placeholder: 'Main godown' },
          { name: 'address', label: 'Address', type: 'textarea' },
          { name: 'is_active', label: 'Active', type: 'switch' },
        ]}
        onCancel={onDone}
        onSubmit={async (v) => {
          if (await saveRow('godowns', row?.id, { ...v, code: v.code.toUpperCase(), address: v.address || null }, 'Godown')) onDone()
        }}
      />
    ),
  }
  return <MasterListPage config={config} />
}

// ------------------------------------------------------------------ Sub-locations
type SubLocRow = { id: string; code: string; name: string; kind: string; godown_id: string; is_active: boolean; godown: { code: string; name: string } | null }
const subLocSchema = z.object({ godown_id: req('Godown'), code: req('Code'), name: req('Name'), kind: z.enum(['rack', 'shelf', 'bin', 'other']), is_active: z.boolean() })
const KIND_LABEL: Record<string, string> = { rack: 'Rack', shelf: 'Shelf', bin: 'Bin', other: 'Other' }

export function SubLocationsPage() {
  const { data: godowns = [] } = useGodowns()
  const godownOptions = godowns.map((g) => ({ value: g.id, label: `${g.code} – ${g.name}` }))
  const config: MasterConfig<SubLocRow> = {
    table: 'sub_locations', iface: 'sub_locations', title: 'Sub-locations', singular: 'Sub-location',
    description: 'Racks, shelves and bins inside each godown',
    select: 'id, code, name, kind, godown_id, is_active, godown:godowns!sub_locations_godown_id_shop_id_fkey (code, name)', defaultSort: 'code', searchColumns: ['code', 'name'],
    columns: [
      { header: 'Godown', cell: (r) => r.godown ? `${r.godown.code} – ${r.godown.name}` : '' },
      { header: 'Code', cell: (r) => <span className="font-mono whitespace-nowrap">{r.code}</span>, sortField: 'code' },
      { header: 'Name', cell: (r) => r.name, sortField: 'name' },
      { header: 'Type', cell: (r) => KIND_LABEL[r.kind] },
      { header: 'Status', cell: (r) => <ActiveBadge active={r.is_active} /> },
    ],
    exportColumns: [
      { header: 'Godown', value: (r) => r.godown?.code }, { header: 'Code', value: (r) => r.code },
      { header: 'Name', value: (r) => r.name }, { header: 'Type', value: (r) => KIND_LABEL[r.kind] },
    ],
    filters: (v, set) => (
      <NativeSelect value={v.godown ?? ''} onChange={(e) => set({ ...v, godown: e.target.value })} className="w-48" aria-label="Filter by godown">
        <option value="">All godowns</option>
        {godownOptions.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </NativeSelect>
    ),
    applyFilters: (q, v) => (v.godown ? q.eq('godown_id', v.godown) : q),
    form: ({ row, readOnly, onDone }) => (
      <MasterForm
        schema={subLocSchema}
        readOnly={readOnly}
        defaults={{ godown_id: row?.godown_id ?? godowns[0]?.id ?? '', code: row?.code ?? '', name: row?.name ?? '', kind: (row?.kind as 'rack') ?? 'rack', is_active: row?.is_active ?? true }}
        fields={[
          { name: 'godown_id', label: 'Godown', type: 'select', options: godownOptions, span: 2 },
          { name: 'code', label: 'Code', placeholder: 'R1-S2' },
          { name: 'name', label: 'Name', placeholder: 'Rack 1, Shelf 2' },
          { name: 'kind', label: 'Type', type: 'select', options: Object.entries(KIND_LABEL).map(([value, label]) => ({ value, label })) },
          { name: 'is_active', label: 'Active', type: 'switch' },
        ]}
        onCancel={onDone}
        onSubmit={async (v) => {
          if (await saveRow('sub_locations', row?.id, { ...v, code: v.code.toUpperCase() }, 'Sub-location')) onDone()
        }}
      />
    ),
  }
  return <MasterListPage config={config} />
}

export function useShopCurrency() {
  return useAuth().settings?.currency ?? 'PKR'
}
