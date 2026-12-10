#!/usr/bin/env node
// Creates the first Super Admin. Run once per environment:
//   SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... node scripts/create-super-admin.mjs <username> <password> "<Full Name>"
import { createClient } from '@supabase/supabase-js'

const [username, password, fullName = 'System Owner'] = process.argv.slice(2)
const url = process.env.SUPABASE_URL
const key = process.env.SUPABASE_SERVICE_ROLE_KEY
if (!url || !key || !username || !password) {
  console.error('Usage: SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... node scripts/create-super-admin.mjs <username> <password> "<Full Name>"')
  process.exit(1)
}
if (password.length < 8 || !/[A-Za-z]/.test(password) || !/[0-9]/.test(password)) {
  console.error('Password must be at least 8 characters with a letter and a number')
  process.exit(1)
}

const admin = createClient(url, key, { auth: { persistSession: false } })
const uname = username.trim().toLowerCase()
const { data, error } = await admin.auth.admin.createUser({
  email: `${uname}@shopstock.local`,
  password,
  email_confirm: true,
  user_metadata: { username: uname },
})
if (error) {
  console.error('Auth error:', error.message)
  process.exit(1)
}
const { error: pErr } = await admin.from('profiles').insert({
  id: data.user.id,
  username: uname,
  full_name: fullName,
  level: 'super_admin',
  shop_id: null,
  must_change_password: false,
})
if (pErr) {
  await admin.auth.admin.deleteUser(data.user.id)
  console.error('Profile error:', pErr.message)
  process.exit(1)
}
console.log(`Super Admin "${uname}" created.`)
