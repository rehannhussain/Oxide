// Username + password login with lockout after 5 failures, suspended-shop
// blocking and a login audit trail. Returns a Supabase session on success.
import { adminClient, anonClient, clientIp, handler, json, usernameToEmail } from '../_shared/common.ts'

const MAX_ATTEMPTS = 5
const GENERIC = 'Invalid username or password'

Deno.serve(
  handler(async (req) => {
    const { username, password } = await req.json().catch(() => ({}))
    if (typeof username !== 'string' || typeof password !== 'string' || !username || !password) {
      return json({ error: 'Username and password are required' }, 400)
    }
    const admin = adminClient()
    const ip = clientIp(req)
    const userAgent = req.headers.get('user-agent')

    const { data: profile } = await admin
      .from('profiles')
      .select('id, username, level, shop_id, is_active, is_locked, failed_attempts, must_change_password, shops:shop_id (status)')
      .eq('username', username.trim())
      .maybeSingle()

    const audit = (success: boolean, reason: string | null) =>
      admin.from('login_audit').insert({
        username: username.trim().toLowerCase(),
        user_id: profile?.id ?? null,
        shop_id: profile?.shop_id ?? null,
        success,
        reason,
        ip,
        user_agent: userAgent,
      })

    if (!profile) {
      await audit(false, 'unknown username')
      return json({ error: GENERIC }, 401)
    }
    if (profile.is_locked) {
      await audit(false, 'account locked')
      return json({ error: 'Your account is locked. Please ask your admin to unlock it.', code: 'locked' }, 423)
    }
    if (!profile.is_active) {
      await audit(false, 'account disabled')
      return json({ error: 'Your account is disabled.', code: 'disabled' }, 403)
    }
    // deno-lint-ignore no-explicit-any
    const shopStatus = (profile as any).shops?.status
    if (profile.level !== 'super_admin' && shopStatus !== 'active') {
      await audit(false, 'shop suspended')
      return json({ error: 'This shop is suspended. Please contact the system owner.', code: 'suspended' }, 403)
    }

    const { data, error } = await anonClient().auth.signInWithPassword({
      email: usernameToEmail(profile.username),
      password,
    })

    if (error || !data.session) {
      const attempts = profile.failed_attempts + 1
      const lock = profile.level !== 'super_admin' && attempts >= MAX_ATTEMPTS
      await admin.from('profiles').update({ failed_attempts: attempts, is_locked: lock }).eq('id', profile.id)
      await audit(false, lock ? 'wrong password, account locked' : 'wrong password')
      if (lock) {
        return json({ error: 'Too many failed attempts. Your account is now locked; ask your admin to unlock it.', code: 'locked' }, 423)
      }
      const left = MAX_ATTEMPTS - attempts
      return json({ error: `${GENERIC}. ${left} attempt${left === 1 ? '' : 's'} left before the account is locked.` }, 401)
    }

    await admin.from('profiles').update({ failed_attempts: 0, last_login_at: new Date().toISOString() }).eq('id', profile.id)
    await audit(true, null)

    return json({
      session: { access_token: data.session.access_token, refresh_token: data.session.refresh_token },
      must_change_password: profile.must_change_password,
    })
  }),
)
