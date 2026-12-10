import { jsPDF } from 'jspdf'
import autoTable from 'jspdf-autotable'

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

/** CSV fallback until the SheetJS (xlsx) package can be installed. Opens directly in Excel. */
export function exportCsv<T>(opts: { columns: ExportColumn<T>[]; rows: T[]; fileName: string }) {
  const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`
  const lines = [opts.columns.map((c) => esc(c.header)).join(',')]
  for (const r of opts.rows) lines.push(opts.columns.map((c) => esc(c.value(r))).join(','))
  const blob = new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = `${opts.fileName}.csv`
  a.click()
  URL.revokeObjectURL(a.href)
}
