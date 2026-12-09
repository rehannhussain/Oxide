/** Columns of the permission matrix. Must match the `perm_action` enum in the database. */
export const ACTIONS = ['view', 'create', 'edit', 'delete', 'post', 'print', 'export', 'voice'] as const
export type PermAction = (typeof ACTIONS)[number]

export const ACTION_LABELS: Record<PermAction, string> = {
  view: 'View',
  create: 'Create',
  edit: 'Edit',
  delete: 'Delete',
  post: 'Post/Approve',
  print: 'Print',
  export: 'Export',
  voice: 'Voice',
}

/** Rows of the permission matrix: every interface. Must match the `interfaces` table seed. */
export type InterfaceGroup = 'General' | 'Masters' | 'Transactions' | 'Reports' | 'Administration'
export interface AppInterface {
  code: string
  name: string
  group: InterfaceGroup
}

export type PermissionSet = Record<string, Partial<Record<PermAction, boolean>>>

export function can(perms: PermissionSet | undefined, iface: string, action: PermAction = 'view'): boolean {
  return Boolean(perms?.[iface]?.[action])
}
