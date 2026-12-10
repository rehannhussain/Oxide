import { expect, type Page } from '@playwright/test'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'

export const SUPABASE_URL = process.env.SUPABASE_URL ?? 'http://127.0.0.1:54321'
const ANON = process.env.SUPABASE_ANON_KEY ?? ''
const SRK = process.env.SUPABASE_SERVICE_ROLE_KEY ?? ''

/** Demo users from scripts/seed-demo.mjs. */
export const U = {
  owner: ['owner', 'Owner1234'],
  sadAdmin: ['sadar.admin', 'Sadar1234'],
  sadStore: ['sadar.store', 'Store1234'],
  sadSales: ['sadar.sales', 'Sales1234'],
  sadAccounts: ['sadar.accounts', 'Accounts1234'],
  gulAdmin: ['gul.admin', 'Gul12345'],
  gulSales: ['gul.sales', 'Sales1234'],
} as const

export async function login(page: Page, [username, password]: readonly [string, string]) {
  await page.goto('/login')
  await page.getByLabel('Username').fill(username)
  await page.locator('#password').fill(password)
  await page.getByRole('button', { name: /sign in/i }).click()
  await page.waitForURL(/\/dashboard/)
}

/** A Supabase client signed in as a demo user, for checks through the API. */
export async function apiAs([username, password]: readonly [string, string]): Promise<SupabaseClient> {
  expect(ANON, 'SUPABASE_ANON_KEY must be set').not.toBe('')
  const c = createClient(SUPABASE_URL, ANON, { auth: { persistSession: false } })
  const { error } = await c.auth.signInWithPassword({ email: `${username}@shopstock.local`, password })
  if (error) throw new Error(`${username}: ${error.message}`)
  return c
}

export function serviceClient(): SupabaseClient {
  expect(SRK, 'SUPABASE_SERVICE_ROLE_KEY must be set').not.toBe('')
  return createClient(SUPABASE_URL, SRK, { auth: { persistSession: false } })
}

/** Total stock of an item code in a shop, as the service role sees it. */
export async function stockOf(shopCode: string, itemCode: string): Promise<number> {
  const db = serviceClient()
  const { data: shop } = await db.from('shops').select('id').eq('code', shopCode).single()
  const { data: item } = await db.from('items').select('id').eq('shop_id', shop!.id).eq('code', itemCode).single()
  const { data } = await db.from('stock_balance').select('qty').eq('item_id', item!.id)
  return (data ?? []).reduce((s, r) => s + Number(r.qty), 0)
}
