import { useForm, type DefaultValues, type FieldValues, type Path, type Resolver } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import type { ZodType } from 'zod'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { NativeSelect } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { cn } from '@/lib/utils'

export interface FieldDef<T> {
  name: Path<T> & string
  label: string
  type?: 'text' | 'number' | 'email' | 'select' | 'switch' | 'textarea'
  options?: { value: string; label: string }[]
  placeholder?: string
  /** Grid span: 1 (half) or 2 (full width). */
  span?: 1 | 2
  disabled?: boolean
  step?: string
}

interface Props<T extends FieldValues> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  schema: ZodType<T, any>
  defaults: DefaultValues<T>
  fields: FieldDef<T>[]
  onSubmit: (values: T) => Promise<void>
  onCancel: () => void
  submitLabel?: string
  readOnly?: boolean
  /** Extra content under the fields (e.g. a thresholds grid). */
  children?: React.ReactNode
}

export function MasterForm<T extends FieldValues>({ schema, defaults, fields, onSubmit, onCancel, submitLabel = 'Save', readOnly, children }: Props<T>) {
  const { register, handleSubmit, formState, watch, setValue } = useForm<T>({ resolver: zodResolver(schema as never) as unknown as Resolver<T>, defaultValues: defaults })
  const errors = formState.errors as Record<string, { message?: string }>

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="space-y-4" noValidate>
      <fieldset disabled={readOnly || formState.isSubmitting} className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {fields.map((f) => {
          const id = `f_${f.name}`
          const error = errors[f.name]?.message
          return (
            <div key={f.name} className={cn('space-y-1', (f.span === 2 || f.type === 'textarea') && 'sm:col-span-2')}>
              {f.type === 'switch' ? (
                <label className="flex items-center gap-3 pt-6 text-sm">
                  <Switch
                    checked={Boolean(watch(f.name))}
                    onCheckedChange={(c) => setValue(f.name, c as never, { shouldDirty: true })}
                    disabled={readOnly || f.disabled}
                    aria-label={f.label}
                  />
                  {f.label}
                </label>
              ) : (
                <>
                  <Label htmlFor={id}>{f.label}</Label>
                  {f.type === 'select' ? (
                    <NativeSelect id={id} disabled={f.disabled} {...register(f.name)}>
                      {f.options?.map((o) => (
                        <option key={o.value} value={o.value}>{o.label}</option>
                      ))}
                    </NativeSelect>
                  ) : f.type === 'textarea' ? (
                    <textarea
                      id={id}
                      rows={2}
                      className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/40"
                      {...register(f.name)}
                    />
                  ) : (
                    <Input
                      id={id}
                      type={f.type === 'number' ? 'number' : f.type === 'email' ? 'email' : 'text'}
                      step={f.step ?? (f.type === 'number' ? '0.01' : undefined)}
                      inputMode={f.type === 'number' ? 'decimal' : undefined}
                      placeholder={f.placeholder}
                      disabled={f.disabled}
                      {...register(f.name)}
                    />
                  )}
                  {error && <p className="text-xs text-danger">{error}</p>}
                </>
              )}
            </div>
          )
        })}
      </fieldset>
      {children}
      <div className="flex justify-end gap-2 pt-2">
        <Button type="button" variant="outline" onClick={onCancel}>{readOnly ? 'Close' : 'Cancel'}</Button>
        {!readOnly && <Button type="submit" disabled={formState.isSubmitting}>{submitLabel}</Button>}
      </div>
    </form>
  )
}
