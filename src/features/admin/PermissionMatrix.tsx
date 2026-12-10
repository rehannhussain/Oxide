import { Fragment } from 'react'
import { ACTIONS, ACTION_LABELS, type PermAction } from '@/lib/permissions'
import { Checkbox } from '@/components/ui/checkbox'
import { cn } from '@/lib/utils'

export interface InterfaceRow {
  code: string
  name: string
  grp: string
  sort: number
  actions: PermAction[]
}

/** Set of "interface:action" keys. */
export type PermKeySet = Set<string>
export const permKey = (iface: string, action: string) => `${iface}:${action}`

interface Props {
  interfaces: InterfaceRow[]
  value: PermKeySet
  onChange?: (next: PermKeySet) => void
  /** Keys that differ from a baseline (e.g. the role) are highlighted. */
  baseline?: PermKeySet
  readOnly?: boolean
}

export function PermissionMatrix({ interfaces, value, onChange, baseline, readOnly }: Props) {
  const groups = [...new Set(interfaces.map((i) => i.grp))]

  const toggle = (keys: string[], on: boolean) => {
    if (!onChange) return
    const next = new Set(value)
    keys.forEach((k) => (on ? next.add(k) : next.delete(k)))
    onChange(next)
  }

  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[760px] text-sm">
        <thead className="sticky top-0 z-10 bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
          <tr>
            <th className="px-3 py-2 text-left font-medium">Interface</th>
            {ACTIONS.map((a) => {
              const keys = interfaces.filter((i) => i.actions.includes(a)).map((i) => permKey(i.code, a))
              const all = keys.length > 0 && keys.every((k) => value.has(k))
              return (
                <th key={a} className="px-2 py-2 text-center font-medium">
                  <div className="flex flex-col items-center gap-1">
                    <span>{ACTION_LABELS[a]}</span>
                    {!readOnly && (
                      <Checkbox checked={all} onCheckedChange={(c) => toggle(keys, c === true)} aria-label={`All ${ACTION_LABELS[a]}`} />
                    )}
                  </div>
                </th>
              )
            })}
          </tr>
        </thead>
        <tbody>
          {groups.map((g) => (
            <Fragment key={g}>
              <tr>
                <td colSpan={ACTIONS.length + 1} className="bg-slate-100/70 px-3 py-1.5 text-xs font-semibold text-slate-600">{g}</td>
              </tr>
              {interfaces.filter((i) => i.grp === g).map((i) => {
                const rowKeys = i.actions.map((a) => permKey(i.code, a))
                const rowAll = rowKeys.every((k) => value.has(k))
                return (
                  <tr key={i.code} className="border-b border-slate-100 hover:bg-slate-50/60">
                    <td className="px-3 py-1.5">
                      <label className="flex items-center gap-2">
                        {!readOnly && (
                          <Checkbox checked={rowAll} onCheckedChange={(c) => toggle(rowKeys, c === true)} aria-label={`All rights on ${i.name}`} />
                        )}
                        {i.name}
                      </label>
                    </td>
                    {ACTIONS.map((a) => {
                      const k = permKey(i.code, a)
                      if (!i.actions.includes(a)) return <td key={a} className="text-center text-slate-300">–</td>
                      const changed = baseline && baseline.has(k) !== value.has(k)
                      return (
                        <td key={a} className={cn('py-1.5 text-center', changed && 'bg-amber-50')}>
                          <Checkbox
                            checked={value.has(k)}
                            disabled={readOnly}
                            onCheckedChange={(c) => toggle([k], c === true)}
                            aria-label={`${i.name} ${ACTION_LABELS[a]}`}
                            className={cn(changed && 'border-warn')}
                          />
                        </td>
                      )
                    })}
                  </tr>
                )
              })}
            </Fragment>
          ))}
        </tbody>
      </table>
    </div>
  )
}
