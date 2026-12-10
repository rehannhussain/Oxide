/** Turns Postgres errors into messages a shop user understands. */
export function friendlyDbError(message: string): string {
  if (/duplicate key|unique/i.test(message)) {
    if (/barcode/i.test(message)) return 'Another item already has this barcode.'
    return 'That code or name is already used in this shop.'
  }
  if (/violates foreign key/i.test(message)) {
    if (/delete|update or delete/i.test(message)) return 'This record is in use and cannot be deleted. Mark it inactive instead.'
    return 'A selected record does not belong to this shop.'
  }
  if (/row-level security|permission denied/i.test(message)) return 'You do not have the right to do this.'
  if (/max_not_below_min/i.test(message)) return 'Max level must be at least the min level.'
  return message
}
