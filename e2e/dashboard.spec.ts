import { expect, test } from '@playwright/test'
import { login, U } from './helpers'

test('dashboard period, 12-month chart and stock charts for the shop admin', async ({ page }) => {
  await login(page, U.sadAdmin)
  const stats = page.getByTestId('period-stats')
  await expect(stats.getByTestId('stat-Sales')).toBeVisible()
  await expect(stats.getByTestId('stat-Purchases')).toBeVisible()
  await expect(page.getByTestId('month-group')).toHaveCount(12)
  await expect(page.getByTestId('stock-by-godown')).toContainText('MAIN')
  await expect(page.getByTestId('stock-by-category')).toContainText('Laptops')

  // Changing the period changes the figures.
  const thisMonth = await stats.getByTestId('stat-Sales').innerText()
  await page.locator('#dash-range').selectOption('year')
  await expect(stats.getByTestId('stat-Sales')).not.toHaveText(thisMonth)
  await page.locator('#dash-range').selectOption('custom')
  await page.locator('#dash-from').fill('2020-01-01')
  await page.locator('#dash-to').fill('2020-01-31')
  await expect(stats.getByTestId('stat-Sales')).toContainText('0 invoices')

  // Hovering a month shows its figures.
  await page.getByTestId('month-group').last().hover()
  await expect(page.getByTestId('monthly-hover')).toContainText('Sales')
})

test('the sales user sees no purchases and no stock value charts', async ({ page }) => {
  await login(page, U.sadSales)
  await expect(page.getByTestId('period-stats').getByTestId('stat-Sales')).toBeVisible()
  await expect(page.getByTestId('period-stats').getByTestId('stat-Purchases')).toHaveCount(0)
  await expect(page.getByTestId('stock-by-godown')).toHaveCount(0)
})

test('the Super Admin sees all shops side by side and opens one', async ({ page }) => {
  await page.goto('/login')
  await page.getByLabel('Username').fill(U.owner[0])
  await page.locator('#password').fill(U.owner[1])
  await page.getByRole('button', { name: /sign in/i }).click()
  await page.waitForURL((u) => !u.pathname.startsWith('/login'))
  await page.goto('/system/all-shops')
  const rows = page.getByTestId('shop-row')
  await expect(rows).toHaveCount(2)
  await expect(rows.filter({ hasText: 'Saddar Computers' })).toBeVisible()
  await expect(rows.filter({ hasText: 'Gulberg Auto Parts' })).toBeVisible()
  await expect(page.getByTestId('shops-total')).toContainText('Total (2 shops)')
  await page.getByRole('button', { name: 'Open Gulberg Auto Parts' }).click()
  await page.waitForURL(/\/dashboard|\/$/)
  await expect(page.getByText('Gulberg Auto Parts').first()).toBeVisible()
})

test('a shop admin cannot open the all-shops view', async ({ page }) => {
  await login(page, U.sadAdmin)
  await expect(page.getByRole('navigation').getByRole('link', { name: 'All shops' })).toHaveCount(0)
  await page.goto('/system/all-shops')
  await expect(page.getByTestId('shop-row')).toHaveCount(0)
})

test('Send now logs the low-stock email; without a key it says why', async ({ page }) => {
  await login(page, U.sadAdmin)
  await page.goto('/admin/settings')
  const log = page.getByTestId('email-log')
  await log.getByRole('button', { name: 'Send now' }).click()
  await expect(log.getByText(/no email key/i).first()).toBeVisible()
  await expect(log).toContainText('stock@example.com')
})
