import { describe, expect, it } from 'vitest'
import { altCodesText } from '@/features/masters/altCodes'
import { gridToRows } from '@/lib/spreadsheet'

describe('part numbers and alternate codes', () => {
  it('writes alternate codes the way the import reads them', () => {
    expect(altCodesText([
      { code: '04465-0K090', kind: 'oem' }, { code: 'D2210', kind: 'cross_ref' }, { code: 'X-1', kind: 'supplier' }, { code: 'F9', kind: 'old' },
    ])).toBe('OEM: 04465-0K090, D2210, SUPPLIER: X-1, OLD: F9')
    expect(altCodesText([])).toBe('')
  })

  it('maps the Part Number and Alternate Codes headers', () => {
    const rows = gridToRows([['Code', 'Part Number', 'Alternate Codes'], ['IT-1', '04465-02220', 'D2210']])
    expect(rows[0]).toMatchObject({ code: 'IT-1', part_no: '04465-02220', alt_codes: 'D2210' })
  })
})
