import { jsPDF } from 'jspdf'
import autoTable from 'jspdf-autotable'
import * as XLSX from 'xlsx'

export interface ExportColumn<T> {
  header: string
  value: (row: T) => string | number | null | undefined
}

/** A4 PDF of a list, with title, shop name and print date. */
export function exportPdf<T>(opts: { title: string; shopName?: string; columns: ExportColumn<T>[]; rows: T[]; fileName: string }) {
  const doc = new jsPDF({ orientation: opts.columns.length > 6 ? 'landscape' : 'portrait', unit: 'mm', format: 'a4' })
  doc.setFontSize(14)
  doc.text(opts.title, 14, 15)
  doc.setFontSize(9)
  doc.text([opts.shopName ?? '', `Printed ${new Date().toLocaleString()}`].filter(Boolean).join('  |  '), 14, 21)
  autoTable(doc, {
    startY: 26,
    head: [opts.columns.map((c) => c.header)],
    body: opts.rows.map((r) => opts.columns.map((c) => String(c.value(r) ?? ''))),
    styles: { fontSize: 8 },
    headStyles: { fillColor: [17, 28, 51] },
  })
  doc.save(`${opts.fileName}.pdf`)
}

/** Excel (.xlsx) export of a list. Numbers stay numbers so totals work in Excel. */
export function exportExcel<T>(opts: { title: string; columns: ExportColumn<T>[]; rows: T[]; fileName: string }) {
  const aoa = [opts.columns.map((c) => c.header), ...opts.rows.map((r) => opts.columns.map((c) => c.value(r) ?? ''))]
  const ws = XLSX.utils.aoa_to_sheet(aoa)
  ws['!cols'] = opts.columns.map((c) => ({ wch: Math.max(12, c.header.length + 2) }))
  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, ws, opts.title.slice(0, 31))
  XLSX.writeFile(wb, `${opts.fileName}.xlsx`)
}
