import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { CheckCircle2, Download, FileUp, Loader2, XCircle } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { downloadTemplate, readWorkbook, type SheetRow } from '@/lib/spreadsheet'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'

export type ImportKind = 'items' | 'suppliers' | 'customers'

const TEMPLATES: Record<ImportKind, { headers: string[]; example: string[][] }> = {
  items: {
    headers: ['Code', 'Name', 'Category', 'Sub Category', 'Brand', 'UoM', 'Purchase Price', 'Sale Price', 'Tax %', 'Barcode', 'Active', 'Part Number', 'Alternate Codes'],
    example: [['IT-001', 'Samsung 980 SSD 1TB', 'Storage', 'SSD', 'Samsung', 'PCS', '18500', '22500', '18', '8806090572203', 'Yes', 'MZ-V8V1T0BW', 'OEM: MZ-V8V1T0, SUPPLIER: HC-SSD-980']],
  },
  suppliers: {
    headers: ['Code', 'Name', 'Contact Person', 'Phone', 'Email', 'Address', 'NTN', 'STRN', 'Opening Balance', 'Opening Balance Side', 'Payment Terms Days', 'Credit Limit'],
    example: [['S-001', 'Ali Traders', 'Ali Raza', '0300-1234567', '', 'Lahore', '1234567-8', '', '25000', 'Cr', '30', '500000']],
  },
  customers: {
    headers: ['Code', 'Name', 'Customer Type', 'Contact Person', 'Phone', 'Email', 'Address', 'NTN', 'STRN', 'Opening Balance', 'Opening Balance Side', 'Payment Terms Days', 'Credit Limit'],
    example: [['C-001', 'Noor Enterprises', 'Wholesale', 'Noor', '0321-7654321', '', 'Lahore', '', '', '10000', 'Dr', '15', '200000']],
  },
}
const THRESHOLD_TEMPLATE = { headers: ['Item Code', 'Godown Code', 'Min Level', 'Max Level', 'Reorder Qty'], example: [['IT-001', 'G1', '20', '200', '150']] }

interface Result {
  ok: boolean
  errors: { row: number; message: string; sheet?: string }[]
  rows?: number
  inserted?: number
  updated?: number
  thresholds?: number
}

export function ImportDialog({ kind, onClose }: { kind: ImportKind; onClose: () => void }) {
  const qc = useQueryClient()
  const [rows, setRows] = useState<SheetRow[] | null>(null)
  const [thresholds, setThresholds] = useState<SheetRow[]>([])
  const [check, setCheck] = useState<Result | null>(null)
  const [busy, setBusy] = useState(false)
  const label = kind === 'items' ? 'items' : kind

  const call = async (dryRun: boolean, data = rows!, th = thresholds): Promise<Result> => {
    const { data: res, error } =
      kind === 'items'
        ? await supabase.rpc('import_items', { p_rows: data, p_thresholds: th, p_dry_run: dryRun })
        : await supabase.rpc('import_parties', { p_kind: kind, p_rows: data, p_dry_run: dryRun })
    if (error) throw new Error(error.message)
    return res as Result
  }

  const load = async (file: File | undefined, which: 'main' | 'thresholds') => {
    if (!file) return
    setBusy(true)
    try {
      const book = await readWorkbook(file)
      const names = Object.keys(book)
      const thName = names.find((n) => n.toLowerCase().startsWith('threshold'))
      const mainName = names.find((n) => n !== thName) ?? names[0]
      const parsed = which === 'main' ? book[mainName] ?? [] : book[thName ?? names[0]] ?? []
      if (!parsed.length) throw new Error('The file has no data rows')
      const main = which === 'main' ? parsed : rows
      // A workbook with a "Thresholds" sheet fills both at once.
      const th = which === 'thresholds' ? parsed : kind === 'items' && thName ? book[thName] : thresholds
      if (which === 'main') setRows(parsed)
      setThresholds(th)
      setCheck(main ? await call(true, main, th) : null)
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const run = async () => {
    setBusy(true)
    try {
      const res = await call(false)
      if (!res.ok) {
        setCheck(res)
        return
      }
      toast.success(
        `Imported: ${res.inserted} new, ${res.updated} updated${res.thresholds ? `, ${res.thresholds} thresholds` : ''}`,
      )
      qc.invalidateQueries({ queryKey: [kind] })
      qc.invalidateQueries({ queryKey: ['item_thresholds'] })
      onClose()
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const t = TEMPLATES[kind]
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-2xl">
        <DialogTitle>Import {label}</DialogTitle>
        <ol className="mb-4 list-decimal space-y-1 pl-5 text-sm text-slate-600">
          <li>Download the Excel template and fill one row per record. Existing codes are updated; new codes are added.</li>
          {kind === 'items' && <li>Categories, sub-categories and units must already exist. Reorder levels go on the optional Thresholds sheet.</li>}
          {kind === 'items' && <li>Alternate Codes are comma-separated; start one with OEM:, SUPPLIER: or OLD: to say what it is. A file with this column replaces each item's codes.</li>}
          <li>Upload the file. Every row is checked first; nothing is saved unless all rows are valid.</li>
        </ol>
        <div className="mb-4 flex flex-wrap gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() =>
              downloadTemplate(`${kind}-template`, [
                { name: kind === 'items' ? 'Items' : kind === 'suppliers' ? 'Suppliers' : 'Customers', ...t },
                ...(kind === 'items' ? [{ name: 'Thresholds', ...THRESHOLD_TEMPLATE }] : []),
              ])
            }
          >
            <Download className="h-4 w-4" /> Download template
          </Button>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1">
            <Label htmlFor="imp_main">Excel or CSV file</Label>
            <input id="imp_main" type="file" accept=".xlsx,.xls,.csv" className="block w-full text-sm file:mr-3 file:rounded-md file:border-0 file:bg-slate-100 file:px-3 file:py-1.5" onChange={(e) => load(e.target.files?.[0], 'main')} />
          </div>
          {kind === 'items' && (
            <div className="space-y-1">
              <Label htmlFor="imp_th">Separate thresholds file (optional)</Label>
              <input id="imp_th" type="file" accept=".xlsx,.xls,.csv" className="block w-full text-sm file:mr-3 file:rounded-md file:border-0 file:bg-slate-100 file:px-3 file:py-1.5" onChange={(e) => load(e.target.files?.[0], 'thresholds')} />
            </div>
          )}
        </div>

        {busy && <p className="mt-4 flex items-center gap-2 text-sm text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Checking…</p>}
        {check && !busy && (
          <div className="mt-4">
            {check.ok ? (
              <p className="flex items-center gap-2 text-sm text-ok">
                <CheckCircle2 className="h-4 w-4" /> {rows?.length} rows{thresholds.length ? ` and ${thresholds.length} thresholds` : ''} are valid and ready to import.
              </p>
            ) : (
              <div>
                <p className="mb-2 flex items-center gap-2 text-sm font-medium text-danger">
                  <XCircle className="h-4 w-4" /> {check.errors.length} problem{check.errors.length === 1 ? '' : 's'} found. Fix the file and upload it again.
                </p>
                <div className="max-h-56 overflow-y-auto rounded border border-red-200 bg-red-50">
                  <table className="w-full text-sm">
                    <tbody>
                      {check.errors.map((e, i) => (
                        <tr key={i} className="border-b border-red-100">
                          <td className="whitespace-nowrap px-3 py-1 text-slate-500">{e.sheet ? `${e.sheet} ` : ''}Row {e.row}</td>
                          <td className="px-3 py-1">{e.message}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        )}

        <div className="mt-5 flex justify-end gap-2">
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button disabled={!check?.ok || busy} onClick={run}><FileUp className="h-4 w-4" /> Import</Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
