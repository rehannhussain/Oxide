import { friendlyDbError } from '@/features/masters/errors'

/** Messages for document save / post failures. Posting functions already raise readable text. */
export function friendlyDocError(message: string): string {
  if (/sub_locations|grn_lines_sub_location_id_godown_id_fkey/i.test(message)) return 'A selected rack/shelf is not in this godown.'
  if (/qty_check|check constraint .*qty/i.test(message)) return 'Every line needs a quantity above zero.'
  if (/reason_check/i.test(message)) return 'Enter a reason for the return.'
  if (/null value in column "(supplier_id|godown_id|item_id)"/i.test(message)) {
    const col = /"(\w+)"/.exec(message)?.[1]
    return col === 'item_id' ? 'Pick an item on every line.' : col === 'supplier_id' ? 'Pick a supplier.' : 'Pick a godown.'
  }
  if (/new row violates row-level security/i.test(message)) return 'You do not have the right to do this here (check your rights or godown access).'
  return friendlyDbError(message)
}
