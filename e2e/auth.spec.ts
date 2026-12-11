import { expect, test } from '@playwright/test'
import { login, serviceClient, U } from './helpers'

test('a user signs in with username and password and lands on the dashboard', async ({ page }) => {
  await login(page, U.sadAdmin)
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible()
  await expect(page.getByText('Saddar Computers').first()).toBeVisible()
})

test('a wrong password says how many attempts are left', async ({ page }) => {
  await page.goto('/login')
  await page.getByLabel('Username').fill('gul.sales')
  await page.locator('#password').fill('wrong-password-1')
  await page.getByRole('button', { name: /sign in/i }).click()
  await expect(page.getByRole('alert')).toContainText(/attempts? left/)
  // A correct sign-in resets the counter.
  await login(page, U.gulSales)
})

test('five wrong passwords lock the account', async ({ page }) => {
  const db = serviceClient()
  const username = `e2e.lock.${Date.now()}`
  const { data: shop } = await db.from('shops').select('id').eq('code', 'GUL').single()
  const { data: u } = await db.auth.admin.createUser({ email: `${username}@shopstock.local`, password: 'Lock12345', email_confirm: true })
  await db.from('profiles').insert({ id: u.user!.id, username, full_name: 'Lockout Test', level: 'user', shop_id: shop!.id, must_change_password: false })
  try {
    await page.goto('/login')
    for (let i = 0; i < 5; i++) {
      await page.getByLabel('Username').fill(username)
      await page.locator('#password').fill(`bad-${i}-pass`)
      await page.getByRole('button', { name: /sign in/i }).click()
      await expect(page.getByRole('alert')).toBeVisible()
    }
    await expect(page.getByRole('alert')).toContainText(/locked/i)
    // Even the right password is refused now.
    await page.getByLabel('Username').fill(username)
    await page.locator('#password').fill('Lock12345')
    await page.getByRole('button', { name: /sign in/i }).click()
    await expect(page.getByRole('alert')).toContainText(/locked/i)
    await expect(page).toHaveURL(/\/login/)
  } finally {
    await db.auth.admin.deleteUser(u.user!.id)
  }
})

test('logout returns to the sign-in page', async ({ page }) => {
  await login(page, U.sadSales)
  await page.getByRole('button', { name: 'User menu' }).click()
  await page.getByRole('menuitem', { name: /logout/i }).click()
  await expect(page).toHaveURL(/\/login/)
})
