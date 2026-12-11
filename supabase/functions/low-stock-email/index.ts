// Daily low-stock email. Called by pg_cron (public.run_low_stock_email) with the service role key,
// or by a Shop Admin from Settings ("Send now") for their own shop only.
// Secrets: RESEND_API_KEY (without it nothing is sent and the log says so), EMAIL_FROM (optional).
import { adminClient, callerClient, handler, HttpError, json } from '../_shared/common.ts'
import { type Digest, pakistanToday, sendDigests } from './core.ts'

Deno.serve(handler(async (req) => {
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
  const bearer = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '')
  const admin = adminClient()
  let onlyShop: string | null = null

  if (!serviceKey || bearer !== serviceKey) {
    // A signed-in user: needs the Settings Edit right, and only their own shop is sent.
    const caller = callerClient(req)
    const { data: user } = await caller.auth.getUser()
    if (!user?.user) throw new HttpError(401, 'Sign in first')
    const { data: can, error } = await caller.rpc('has_perm', { p_interface: 'settings', p_action: 'edit' })
    if (error || can !== true) throw new HttpError(403, 'Sending the low-stock email needs the Edit right on Settings')
    const { data: shop } = await caller.rpc('current_shop_id')
    if (!shop) throw new HttpError(400, 'Pick a shop first')
    onlyShop = shop as string
  }

  const { data, error } = await admin.rpc('low_stock_digest')
  if (error) throw new HttpError(500, error.message)
  const digests = ((data ?? []) as Digest[]).filter((d) => !onlyShop || d.shop_id === onlyShop)
  if (onlyShop && !digests.length) throw new HttpError(400, 'Switch on the low-stock email and enter an address in Settings first')

  const logs = await sendDigests(digests, {
    apiKey: Deno.env.get('RESEND_API_KEY'),
    from: Deno.env.get('EMAIL_FROM') ?? 'ShopStock <onboarding@resend.dev>',
    today: pakistanToday(),
  })
  if (logs.length) {
    const { error: logErr } = await admin.from('email_log').insert(logs)
    if (logErr) console.error('email_log', logErr.message)
  }
  return json({ results: logs.map((l) => ({ shop_id: l.shop_id, status: l.status, items: l.items, detail: l.detail })) })
}))
