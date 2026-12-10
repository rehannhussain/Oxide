import { FileDown, FileSpreadsheet, Printer, Search } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

interface Props {
  search: string
  onSearch: (v: string) => void
  placeholder?: string
  filters?: React.ReactNode
  /** Export rights gate these buttons. */
  canExport?: boolean
  canPrint?: boolean
  onExcel?: () => void
  onPdf?: () => void
}

export function ListToolbar({ search, onSearch, placeholder = 'Search…', filters, canExport, canPrint, onExcel, onPdf }: Props) {
  return (
    <div className="no-print mb-3 flex flex-wrap items-center gap-2">
      <div className="relative min-w-56 flex-1 sm:max-w-xs">
        <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" />
        <Input value={search} onChange={(e) => onSearch(e.target.value)} placeholder={placeholder} className="pl-8" aria-label="Search" />
      </div>
      {filters}
      <div className="flex-1" />
      {canExport && onExcel && (
        <Button variant="outline" size="sm" onClick={onExcel}>
          <FileSpreadsheet className="h-4 w-4" /> Excel
        </Button>
      )}
      {canExport && onPdf && (
        <Button variant="outline" size="sm" onClick={onPdf}>
          <FileDown className="h-4 w-4" /> PDF
        </Button>
      )}
      {canPrint && (
        <Button variant="outline" size="sm" onClick={() => window.print()}>
          <Printer className="h-4 w-4" /> Print
        </Button>
      )}
    </div>
  )
}

export function Pager({ page, pageSize, total, onPage }: { page: number; pageSize: number; total: number; onPage: (p: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / pageSize))
  const from = total === 0 ? 0 : page * pageSize + 1
  const to = Math.min(total, (page + 1) * pageSize)
  return (
    <div className="no-print flex items-center justify-between border-t border-slate-100 px-3 py-2 text-sm text-slate-500">
      <span>
        {from}–{to} of {total}
      </span>
      <div className="flex gap-2">
        <Button variant="outline" size="sm" disabled={page === 0} onClick={() => onPage(page - 1)}>
          Previous
        </Button>
        <Button variant="outline" size="sm" disabled={page + 1 >= pages} onClick={() => onPage(page + 1)}>
          Next
        </Button>
      </div>
    </div>
  )
}

export function SortHeader({ label, field, sort, onSort }: { label: string; field: string; sort: { field: string; asc: boolean }; onSort: (f: string) => void }) {
  const active = sort.field === field
  return (
    <button className="inline-flex items-center gap-1 uppercase hover:text-slate-800" onClick={() => onSort(field)}>
      {label}
      <span className="text-[10px]">{active ? (sort.asc ? '▲' : '▼') : ''}</span>
    </button>
  )
}
