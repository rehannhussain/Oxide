export type AltKind = 'oem' | 'cross_ref' | 'supplier' | 'old'
export interface AltCode { code: string; kind: AltKind; note?: string | null }
export const ALT_KINDS: { value: AltKind; label: string; prefix: string }[] = [
  { value: 'oem', label: 'OEM', prefix: 'OEM:' },
  { value: 'cross_ref', label: 'Cross-reference', prefix: '' },
  { value: 'supplier', label: 'Supplier code', prefix: 'SUPPLIER:' },
  { value: 'old', label: 'Old code', prefix: 'OLD:' },
]
/** "OEM: 04465-0K090, D2210" — the form the import file uses. */
export const altCodesText = (codes: AltCode[] = []) =>
  codes.map((c) => `${ALT_KINDS.find((k) => k.value === c.kind)?.prefix ?? ''}${c.kind === 'cross_ref' ? '' : ' '}${c.code}`.trim()).join(', ')

