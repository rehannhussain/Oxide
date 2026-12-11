import { useEffect, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useForm, type Resolver } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { toast } from 'sonner'
import { ImagePlus } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { callFunction, unwrap } from '@/lib/api'
import { useAuth } from '@/features/auth/AuthProvider'
import { PageHeader } from '@/components/layout/AppShell'
import { EmailLog } from './EmailLog'
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { NativeSelect } from '@/components/ui/select'
import { Button } from '@/components/ui/button'

const DOC_TYPES: [string, string][] = [
  ['GRN', 'Goods Receipt Note'], ['PR', 'Purchase Return'], ['SI', 'Sales Invoice'], ['SR', 'Sales Return'],
  ['ST', 'Stock Transfer'], ['SA', 'Stock Adjustment'], ['SP', 'Supplier Payment'], ['CR', 'Customer Receipt'],
]
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const prefix = z.string().trim().toUpperCase().regex(/^[A-Z0-9]{1,6}$/, '1–6 letters/numbers')

const schema = z.object({
  name: z.string().trim().min(2, 'Required'),
  address: z.string(),
  phone: z.string(),
  ntn: z.string(),
  strn: z.string(),
  currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/, '3-letter code, e.g. PKR'),
  default_tax_pct: z.coerce.number().min(0).max(100),
  allow_negative_stock: z.boolean(),
  cost_includes_tax: z.boolean(),
  freight_in_cost: z.boolean(),
  low_stock_email_enabled: z.boolean(),
  low_stock_email_to: z.union([z.literal(''), z.string().trim().email('Not a valid email')]),
  session_timeout_minutes: z.coerce.number().int().min(5, 'At least 5 minutes').max(480, 'At most 480 minutes'),
  fy_start_month: z.coerce.number().int().min(1).max(12),
  prefixes: z.record(z.string(), prefix),
  voice_enabled: z.boolean(),
  voice_speak_replies: z.boolean(),
  voice_default_lang: z.enum(['en-US', 'ur-PK']),
  openrouter_model: z.string(),
  openrouter_fallback_model: z.string().min(1),
}).refine((v) => !v.low_stock_email_enabled || v.low_stock_email_to !== '', { path: ['low_stock_email_to'], message: 'Enter the email that receives the alert' })
type FormValues = z.infer<typeof schema>

export function SettingsPage() {
  const { shop, can, refresh } = useAuth()
  const qc = useQueryClient()
  const editable = can('settings', 'edit')
  const [logoUrl, setLogoUrl] = useState<string | null>(null)

  const { data } = useQuery({
    queryKey: ['settings', shop?.id],
    enabled: Boolean(shop),
    queryFn: async () => {
      const [s, sh] = await Promise.all([
        supabase.from('settings').select('*').eq('shop_id', shop!.id).single(),
        supabase.from('shops').select('*').eq('id', shop!.id).single(),
      ])
      return { settings: unwrap(s), shop: unwrap(sh) }
    },
  })

  const { register, handleSubmit, reset, watch, setValue, formState } = useForm<FormValues>({ resolver: zodResolver(schema) as unknown as Resolver<FormValues> })
  const errors = formState.errors

  useEffect(() => {
    if (!data) return
    const { settings: s, shop: sh } = data
    reset({
      name: sh.name, address: sh.address ?? '', phone: sh.phone ?? '', ntn: sh.ntn ?? '', strn: sh.strn ?? '',
      currency: s.currency, default_tax_pct: s.default_tax_pct, allow_negative_stock: s.allow_negative_stock,
      cost_includes_tax: s.cost_includes_tax, freight_in_cost: s.freight_in_cost,
      low_stock_email_enabled: s.low_stock_email_enabled, low_stock_email_to: s.low_stock_email_to ?? '',
      session_timeout_minutes: s.session_timeout_minutes, fy_start_month: s.fy_start_month,
      prefixes: Object.fromEntries(DOC_TYPES.map(([k]) => [k, s.doc_type_prefixes?.[k] ?? k])),
      voice_enabled: s.voice_enabled, voice_speak_replies: s.voice_speak_replies, voice_default_lang: s.voice_default_lang,
      openrouter_model: s.openrouter_model ?? '', openrouter_fallback_model: s.openrouter_fallback_model,
    })
    if (sh.logo_path) supabase.storage.from('shop-files').createSignedUrl(sh.logo_path, 3600).then(({ data: u }) => setLogoUrl(u?.signedUrl ?? null))
  }, [data, reset])

  const onSubmit = async (v: FormValues) => {
    const a = await supabase.from('shops').update({ name: v.name, address: v.address || null, phone: v.phone || null, ntn: v.ntn || null, strn: v.strn || null }).eq('id', shop!.id)
    if (a.error) return void toast.error(a.error.message)
    const b = await supabase.from('settings').update({
      currency: v.currency, default_tax_pct: v.default_tax_pct, allow_negative_stock: v.allow_negative_stock,
      cost_includes_tax: v.cost_includes_tax, freight_in_cost: v.freight_in_cost,
      low_stock_email_enabled: v.low_stock_email_enabled, low_stock_email_to: v.low_stock_email_to || null,
      session_timeout_minutes: v.session_timeout_minutes, fy_start_month: v.fy_start_month, doc_type_prefixes: v.prefixes,
      voice_enabled: v.voice_enabled, voice_speak_replies: v.voice_speak_replies, voice_default_lang: v.voice_default_lang,
      openrouter_model: v.openrouter_model || null, openrouter_fallback_model: v.openrouter_fallback_model,
    }).eq('shop_id', shop!.id)
    if (b.error) return void toast.error(b.error.message)
    toast.success('Settings saved')
    qc.invalidateQueries({ queryKey: ['settings'] })
    qc.invalidateQueries({ queryKey: ['ai_context'] })
    await refresh()
  }

  const uploadLogo = async (f: File | undefined) => {
    if (!f) return
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(f.type)) return toast.error('Use a PNG, JPG or WebP image')
    if (f.size > 2 * 1024 * 1024) return toast.error('Logo must be 2 MB or smaller')
    const path = `${shop!.id}/logo/logo-${Date.now()}.${f.type.split('/')[1].replace('jpeg', 'jpg')}`
    const up = await supabase.storage.from('shop-files').upload(path, f, { contentType: f.type })
    if (up.error) return toast.error(up.error.message)
    const old = data?.shop.logo_path
    const res = await supabase.from('shops').update({ logo_path: path }).eq('id', shop!.id)
    if (res.error) return toast.error(res.error.message)
    if (old) await supabase.storage.from('shop-files').remove([old])
    setLogoUrl(URL.createObjectURL(f))
    toast.success('Logo updated')
    qc.invalidateQueries({ queryKey: ['settings'] })
  }

  if (!shop || !data) return null
  const f = (name: keyof FormValues, label: string, extra?: React.InputHTMLAttributes<HTMLInputElement>) => (
    <div className="space-y-1">
      <Label htmlFor={`s_${name}`}>{label}</Label>
      <Input id={`s_${name}`} {...extra} {...register(name)} />
      {errors[name] && <p className="text-xs text-danger">{errors[name]?.message as string}</p>}
    </div>
  )
  const toggle = (name: 'allow_negative_stock' | 'cost_includes_tax' | 'freight_in_cost' | 'low_stock_email_enabled' | 'voice_enabled' | 'voice_speak_replies', label: string, hint: string) => (
    <label className="flex items-start gap-3 text-sm">
      <Switch checked={Boolean(watch(name))} onCheckedChange={(c) => setValue(name, c, { shouldDirty: true })} disabled={!editable} aria-label={label} className="mt-0.5" />
      <span><span className="font-medium">{label}</span><span className="block text-xs text-slate-500">{hint}</span></span>
    </label>
  )

  return (
    <div className="max-w-4xl">
      <PageHeader title="Settings" description={`Settings of ${shop.name}`} />
      <form onSubmit={handleSubmit(onSubmit)} noValidate>
        <fieldset disabled={!editable || formState.isSubmitting} className="space-y-5">
          <Card>
            <CardHeader><CardTitle>Shop profile</CardTitle><CardDescription>Printed on invoices and reports.</CardDescription></CardHeader>
            <CardContent className="grid gap-5 sm:grid-cols-[1fr_160px]">
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="sm:col-span-2">{f('name', 'Shop name')}</div>
                <div className="sm:col-span-2">{f('address', 'Address')}</div>
                {f('phone', 'Phone')}
                {f('ntn', 'NTN')}
                {f('strn', 'STRN')}
                <div className="space-y-1">
                  <Label>Shop code / prefix</Label>
                  <Input value={`${data.shop.code} / ${data.shop.doc_prefix}`} disabled />
                  <p className="text-xs text-slate-500">Only the system owner can change these.</p>
                </div>
              </div>
              <div className="space-y-2">
                <Label>Logo</Label>
                <div className="flex h-32 items-center justify-center overflow-hidden rounded-md border border-dashed border-slate-300 bg-slate-50">
                  {logoUrl ? <img src={logoUrl} alt="Shop logo" className="max-h-full max-w-full object-contain" /> : <span className="text-xs text-slate-400">No logo</span>}
                </div>
                {editable && (
                  <label className="flex cursor-pointer items-center justify-center gap-1 rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs hover:bg-slate-50">
                    <ImagePlus className="h-3.5 w-3.5" /> Upload logo
                    <input type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" onChange={(e) => uploadLogo(e.target.files?.[0])} />
                  </label>
                )}
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle>Document numbers</CardTitle>
              <CardDescription>Numbers look like <span className="font-mono">{watch('prefixes')?.GRN ?? 'GRN'}-{data.shop.doc_prefix}-{new Date().getFullYear()}-00001</span> and restart each year.</CardDescription></CardHeader>
            <CardContent className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {DOC_TYPES.map(([k, label]) => (
                <div key={k} className="space-y-1">
                  <Label htmlFor={`p_${k}`}>{label}</Label>
                  <Input id={`p_${k}`} className="font-mono uppercase" {...register(`prefixes.${k}` as const)} />
                  {errors.prefixes?.[k] && <p className="text-xs text-danger">{errors.prefixes[k]?.message}</p>}
                </div>
              ))}
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle>Stock, tax and money</CardTitle></CardHeader>
            <CardContent className="grid gap-4 sm:grid-cols-3">
              {f('currency', 'Currency')}
              {f('default_tax_pct', 'Default tax % for new items', { type: 'number', step: '0.01' })}
              <div className="space-y-1">
                <Label htmlFor="s_fy">Financial year starts in</Label>
                <NativeSelect id="s_fy" {...register('fy_start_month')}>
                  {MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
                </NativeSelect>
              </div>
              <div className="sm:col-span-3">{toggle('allow_negative_stock', 'Allow negative stock', 'Off (recommended): a sale or transfer is blocked when there is not enough stock.')}</div>
              <div className="sm:col-span-3">{toggle('freight_in_cost', 'Add GRN freight to item cost', 'On: freight on a GRN is spread over its lines by value and raises the average cost.')}</div>
              <div className="sm:col-span-3">{toggle('cost_includes_tax', 'Include purchase tax in item cost', 'Off (usual when input tax is claimed back): cost is the price after discount, before tax.')}</div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle>Alerts and security</CardTitle></CardHeader>
            <CardContent className="grid gap-4 sm:grid-cols-2">
              <div className="sm:col-span-2">{toggle('low_stock_email_enabled', 'Daily low-stock email', 'Every day at 8:00 AM Pakistan time, emails the items at or below their minimum level. Save settings before using Send now.')}</div>
              {f('low_stock_email_to', 'Send low-stock email to', { type: 'email' })}
              {f('session_timeout_minutes', 'Log out after inactivity (minutes)', { type: 'number', step: '1' })}
              {shop && <EmailLog shopId={shop.id} canSend={editable} />}
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle>Voice assistant</CardTitle>
              <CardDescription>The Ask button in the top bar. Who may use it on which screen is set by the Voice right in Roles &amp; Permissions. It only reads data, opens screens and saves drafts.</CardDescription></CardHeader>
            <CardContent className="grid gap-4 sm:grid-cols-2">
              <div className="sm:col-span-2">{toggle('voice_enabled', 'Assistant on for this shop', 'Off hides the Ask button for everyone in this shop.')}</div>
              <div className="sm:col-span-2">{toggle('voice_speak_replies', 'Speak replies by default', 'Each user can still turn speaking on or off in the panel.')}</div>
              <div className="space-y-1">
                <Label htmlFor="s_lang">Default speech language</Label>
                <NativeSelect id="s_lang" {...register('voice_default_lang')}>
                  <option value="en-US">English (en-US)</option>
                  <option value="ur-PK">Urdu (ur-PK)</option>
                </NativeSelect>
              </div>
              <div />
              <ModelSelect id="s_model" label="Model" hint="Free models with tool calling only, so nothing is ever billed. Empty = the server default."
                value={watch('openrouter_model')} onChange={(v) => setValue('openrouter_model', v, { shouldDirty: true })} allowDefault disabled={!editable} />
              <ModelSelect id="s_fallback" label="Fallback model" hint="Used once when the main model is busy."
                value={watch('openrouter_fallback_model')} onChange={(v) => setValue('openrouter_fallback_model', v, { shouldDirty: true })} disabled={!editable} />
            </CardContent>
          </Card>
        </fieldset>
        {editable && (
          <div className="sticky bottom-0 mt-5 flex justify-end border-t border-slate-200 bg-surface/95 py-3">
            <Button type="submit" disabled={formState.isSubmitting || !formState.isDirty}>Save settings</Button>
          </div>
        )}
      </form>
    </div>
  )
}

/** Picks from OpenRouter's free tool-calling models, listed by the assistant function. */
function ModelSelect({ id, label, hint, value, onChange, allowDefault, disabled }: {
  id: string; label: string; hint: string; value: string; onChange: (v: string) => void; allowDefault?: boolean; disabled?: boolean
}) {
  const { data, error } = useQuery({
    queryKey: ['free_models'],
    staleTime: 3600_000,
    retry: false,
    queryFn: async () => (await callFunction<{ models: { id: string; name: string }[] }>('assistant', { action: 'models' })).models,
  })
  const models = data ?? []
  const known = !value || models.some((m) => m.id === value)
  return (
    <div className="space-y-1">
      <Label htmlFor={id}>{label}</Label>
      <NativeSelect id={id} value={value} onChange={(e) => onChange(e.target.value)} disabled={disabled}>
        {allowDefault && <option value="">Server default</option>}
        {!known && <option value={value}>{value}</option>}
        {models.map((m) => <option key={m.id} value={m.id}>{m.name} ({m.id})</option>)}
      </NativeSelect>
      <p className="text-xs text-slate-500">{error ? `Could not load the model list: ${(error as Error).message}` : hint}</p>
    </div>
  )
}
