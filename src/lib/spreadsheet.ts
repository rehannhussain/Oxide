/** Reading and writing spreadsheets (xlsx, xls, csv) for import and export, via SheetJS. */
import * as XLSX from 'xlsx'

export type SheetRow = Record<string, string> & { _row: string }

/** Normalises a header like "Sale Price (PKR)" to "sale_price". */
export function normaliseHeader(h: string): string {
  return h
    .replace(/\(.*?\)/g, '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '')
}

/** RFC 4180 CSV parser (quotes, escaped quotes, newlines inside quotes, BOM). */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let inQuotes = false
  const s = text.replace(/^﻿/, '')
  for (let i = 0; i < s.length; i++) {
    const c = s[i]
    if (inQuotes) {
      if (c === '"' && s[i + 1] === '"') {
        field += '"'
        i++
      } else if (c === '"') inQuotes = false
      else field += c
    } else if (c === '"') inQuotes = true
    else if (c === ',') {
      row.push(field)
      field = ''
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++
      row.push(field)
      rows.push(row)
      row = []
      field = ''
    } else field += c
  }
  if (field !== '' || row.length) {
    row.push(field)
    rows.push(row)
  }
  return rows.filter((r) => r.some((v) => v.trim() !== ''))
}

/** Template headers whose normalised form differs from the field name. */
const ALIASES: Record<string, string> = { part_number: 'part_no', part: 'part_no', alternate_codes: 'alt_codes', alt_code: 'alt_codes', tax: 'tax_pct', tax_percent: 'tax_pct', unit: 'uom', subcategory: 'sub_category', type: 'customer_type' }

/** Turns a grid into objects keyed by normalised header; `_row` is the spreadsheet row number. */
export function gridToRows(grid: string[][]): SheetRow[] {
  if (!grid.length) return []
  const headers = grid[0].map((h) => {
    const n = normaliseHeader(h)
    return ALIASES[n] ?? n
  })
  return grid.slice(1).map((cells, i) => {
    const obj: Record<string, string> = { _row: String(i + 2) }
    headers.forEach((h, j) => {
      if (h) obj[h] = (cells[j] ?? '').trim()
    })
    return obj as SheetRow
  })
}

/** Reads every sheet of a workbook (or a CSV) into rows keyed by normalised header. */
export async function readWorkbook(file: File): Promise<Record<string, SheetRow[]>> {
  const name = file.name.toLowerCase()
  if (!/\.(xlsx|xls|csv|txt)$/.test(name)) throw new Error('Upload an Excel (.xlsx) or CSV file')
  if (name.endsWith('.csv') || name.endsWith('.txt')) return { Sheet1: gridToRows(parseCsv(await file.text())) }
  const wb = XLSX.read(await file.arrayBuffer(), { type: 'array' })
  const out: Record<string, SheetRow[]> = {}
  for (const sheetName of wb.SheetNames) {
    const grid = XLSX.utils.sheet_to_json<string[]>(wb.Sheets[sheetName], { header: 1, raw: false, defval: '', blankrows: false })
    out[sheetName] = gridToRows(grid.map((r) => r.map((c) => String(c ?? ''))))
  }
  return out
}

/** First sheet's rows. */
export async function readRows(file: File): Promise<SheetRow[]> {
  const book = await readWorkbook(file)
  return Object.values(book)[0] ?? []
}

/** Downloads an .xlsx template with one sheet per entry. */
export function downloadTemplate(fileName: string, sheets: { name: string; headers: string[]; example: string[][] }[]) {
  const wb = XLSX.utils.book_new()
  for (const sh of sheets) {
    const ws = XLSX.utils.aoa_to_sheet([sh.headers, ...sh.example])
    ws['!cols'] = sh.headers.map((h) => ({ wch: Math.max(12, h.length + 2) }))
    XLSX.utils.book_append_sheet(wb, ws, sh.name)
  }
  XLSX.writeFile(wb, `${fileName}.xlsx`)
}
