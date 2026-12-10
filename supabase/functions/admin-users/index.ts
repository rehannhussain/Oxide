// User and shop administration that needs the Auth admin API.
// Every action first checks the caller's rights with the caller's own JWT
// (RLS + has_perm), and only then uses the service role.
import {
  adminClient,
  anonClient,
  callerClient,
  handler,
  HttpError,
  json,
  passwordProblem,
  USERNAME_RE,
  usernameToEmail,
} from '../_shared/common.ts'
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'

type Body = Record<string, unknown>

async function rpcBool(client: SupabaseClient, fn: string, args: Body): Promise<boolean> {
  const { data, error } = await client.rpc(fn, args)
  if (error) throw new HttpError(400, error.message)
  return data === true
}

function requirePassword(pw: unknown) {
  const p = passwordProblem(pw)
  if (p) throw new HttpError(400, p)
  return pw as string
}

function requireUsername(u: unknown) {
  if (typeof u !== 'string' || !USERNAME_RE.test(u.trim())) {
    throw new HttpError(400, 'Username must be 3-30 characters: letters, numbers, dot, dash or underscore')
  }
  return u.trim().toLowerCase()
}

/** Creates the auth user and its profile; removes the auth user again if the profile fails. */
async function createAccount(opts: {
  username: string
  password: string
  full_name: string
  level: 'shop_admin' | 'user'
  shop_id: string
  role_id: string | null
  actor: string
}) {
  const admin = adminClient()
  const { data: existing } = await admin.from('profiles').select('id').eq('username', opts.username).maybeSingle()
  if (existing) throw new HttpError(409, 'That username is already taken')

  const { data: created, error } = await admin.auth.admin.createUser({
    email: usernameToEmail(opts.username),
    password: opts.password,
    email_confirm: true,
    user_metadata: { username: opts.username },
  })
  if (error || !created.user) throw new HttpError(400, error?.message ?? 'Could not create user')

  const { error: pErr } = await admin.from('profiles').insert({
    id: created.user.id,
    username: opts.username,
    full_name: opts.full_name,
    level: opts.level,
    shop_id: opts.shop_id,
    role_id: opts.role_id,
    must_change_password: true,
    created_by: opts.actor,
  })
  if (pErr) {
    await admin.auth.admin.deleteUser(created.user.id)
    throw new HttpError(400, pErr.message)
  }
  return created.user.id
}

Deno.serve(
  handler(async (req) => {
    const caller = callerClient(req)
    const { data: who } = await caller.auth.getUser()
    if (!who.user) throw new HttpError(401, 'Not signed in')
    const actor = who.user.id
    const body: Body = await req.json().catch(() => ({}))
    const admin = adminClient()

    switch (body.action) {
      // Super Admin: open a shop and create its first Shop Admin in one step.
      case 'create_shop': {
        if (!(await rpcBool(caller, 'is_super_admin', {}))) throw new HttpError(403, 'Only the Super Admin can open shops')
        const shop = (body.shop ?? {}) as Body
        const shopAdmin = (body.admin ?? {}) as Body
        const username = requireUsername(shopAdmin.username)
        const password = requirePassword(shopAdmin.password)
        if (!shopAdmin.full_name) throw new HttpError(400, 'Shop Admin name is required')

        const { data: newShop, error } = await admin
          .from('shops')
          .insert({
            code: String(shop.code ?? '').toUpperCase(),
            name: shop.name,
            address: shop.address ?? null,
            phone: shop.phone ?? null,
            ntn: shop.ntn ?? null,
            strn: shop.strn ?? null,
            doc_prefix: String(shop.doc_prefix ?? shop.code ?? '').toUpperCase(),
            created_by: actor,
          })
          .select('id')
          .single()
        if (error) throw new HttpError(400, error.message)

        try {
          const userId = await createAccount({
            username,
            password,
            full_name: String(shopAdmin.full_name),
            level: 'shop_admin',
            shop_id: newShop.id,
            role_id: null,
            actor,
          })
          return json({ shop_id: newShop.id, user_id: userId })
        } catch (e) {
          await admin.from('shops').delete().eq('id', newShop.id)
          throw e
        }
      }

      // Shop Admin (or a user with Users/Create): add a user to a shop.
      case 'create_user': {
        const shopId = String(body.shop_id ?? '')
        const level = body.level === 'shop_admin' ? 'shop_admin' : 'user'
        if (level === 'shop_admin') {
          if (!(await rpcBool(caller, 'is_super_admin', {}))) throw new HttpError(403, 'Only the Super Admin can create Shop Admins')
        } else {
          const { data: canShop } = await caller.rpc('can_access_shop', { p_shop: shopId })
          const canCreate = await rpcBool(caller, 'has_perm', { p_interface: 'users', p_action: 'create' })
          if (!canShop || !canCreate) throw new HttpError(403, 'You do not have the right to create users in this shop')
        }
        const roleId = (body.role_id as string) || null
        if (roleId) {
          const { data: role } = await admin.from('roles').select('shop_id').eq('id', roleId).maybeSingle()
          if (role?.shop_id !== shopId) throw new HttpError(400, 'Role belongs to another shop')
        }
        if (!body.full_name) throw new HttpError(400, 'Full name is required')
        const userId = await createAccount({
          username: requireUsername(body.username),
          password: requirePassword(body.password),
          full_name: String(body.full_name),
          level,
          shop_id: shopId,
          role_id: level === 'user' ? roleId : null,
          actor,
        })
        return json({ user_id: userId })
      }

      // Admin resets another user's password; the user must change it at next login.
      case 'reset_password': {
        const userId = String(body.user_id ?? '')
        if (!(await rpcBool(caller, 'can_manage_user', { p_user: userId, p_action: 'edit' }))) {
          throw new HttpError(403, 'You cannot manage this user')
        }
        const password = requirePassword(body.password)
        const { error } = await admin.auth.admin.updateUserById(userId, { password })
        if (error) throw new HttpError(400, error.message)
        await admin.from('profiles').update({ must_change_password: true, is_locked: false, failed_attempts: 0 }).eq('id', userId)
        return json({ ok: true })
      }

      // Any user changes their own password (also used for the forced first-login change).
      case 'change_own_password': {
        const { data: me } = await admin.from('profiles').select('username').eq('id', actor).single()
        const { error: signErr } = await anonClient().auth.signInWithPassword({
          email: usernameToEmail(me!.username),
          password: String(body.current_password ?? ''),
        })
        if (signErr) throw new HttpError(400, 'Current password is incorrect')
        const password = requirePassword(body.new_password)
        if (password === body.current_password) throw new HttpError(400, 'New password must be different')
        const { error } = await admin.auth.admin.updateUserById(actor, { password })
        if (error) throw new HttpError(400, error.message)
        await admin.from('profiles').update({ must_change_password: false }).eq('id', actor)
        return json({ ok: true })
      }

      default:
        throw new HttpError(400, 'Unknown action')
    }
  }),
)
