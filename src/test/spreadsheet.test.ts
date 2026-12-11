import * as XLSX from 'xlsx'
import { gridToRows, normaliseHeader, parseCsv, readWorkbook } from '@/lib/spreadsheet'

describe('spreadsheet import helpers', () => {
  it('normalises template headers to field names', () => {
    expect(normaliseHeader('Sale Price (PKR)')).toBe('sale_price')
    expect(normaliseHeader(' Tax % ')).toBe('tax')
    expect(normaliseHeader('Sub Category')).toBe('sub_category')
    expect(normaliseHeader('Opening Balance Side')).toBe('opening_balance_side')
  })

  it('parses CSV with quotes, commas and line breaks inside quotes', () => {
    const grid = parseCsv('﻿Code,Name,Address\r\nC1,"Ali, Traders","Shop 5\nMain Bazar"\r\nC2,"Said ""Bhai""",\r\n\r\n')
    expect(grid).toEqual([
      ['Code', 'Name', 'Address'],
      ['C1', 'Ali, Traders', 'Shop 5\nMain Bazar'],
      ['C2', 'Said "Bhai"', ''],
    ])
  })

  it('maps template headers like "Tax %" to field names', () => {
    expect(gridToRows([['Code', 'Tax %', 'Unit'], ['A', '17', 'PCS']])[0]).toEqual({ _row: '2', code: 'A', tax_pct: '17', uom: 'PCS' })
  })

  it('keeps the spreadsheet row number for error messages', () => {
    const rows = gridToRows([['Code', 'Name'], ['A', 'x'], ['B', 'y']])
    expect(rows[1]).toEqual({ _row: '3', code: 'B', name: 'y' })
  })

  it('reads every sheet of an .xlsx workbook', async () => {
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Code', 'Name', 'Sale Price'], ['IT-1', 'Wireless mouse', 950]]), 'Items')
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Item Code', 'Godown Code', 'Min Level'], ['IT-1', 'G1', 20]]), 'Thresholds')
    const buf = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer
    const file = new File([buf], 'items.xlsx')
    const book = await readWorkbook(file)
    expect(book.Items[0]).toMatchObject({ code: 'IT-1', name: 'Wireless mouse', sale_price: '950' })
    expect(book.Thresholds[0]).toMatchObject({ item_code: 'IT-1', godown_code: 'G1', min_level: '20' })
  })

  it('rejects other file types', async () => {
    await expect(readWorkbook(new File(['x'], 'notes.pdf'))).rejects.toThrow(/Excel/)
  })
})
