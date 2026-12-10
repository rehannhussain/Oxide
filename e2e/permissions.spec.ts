import { expect, test } from '@playwright/test'
import { login, U } from './helpers'

test('the store keeper sees stock screens but not sales', async ({ page }) => {
  await login(page, U.sadStore)
  const nav = page.getByRole('navigation')
  await expect(nav.getByRole('link', { name: 'GRN', exact: true })).toBeVisible()
  await expect(nav.getByRole('link', { name: 'Stock Transfer' })).toBeVisible()
  await expect(nav.getByRole('link', { name: 'Sales Invoice' })).toHaveCount(0)
  await expect(nav.getByRole('link', { name: 'Users' })).toHaveCount(0)
})

test('typing the URL of a screen without the right shows Access Denied', async ({ page }) => {
  await login(page, U.sadStore)
  await page.goto('/txn/sales-invoices')
  await expect(page.getByRole('heading', { name: 'Access Denied' })).toBeVisible()
  await page.goto('/admin/users')
  await expect(page.getByRole('heading', { name: 'Access Denied' })).toBeVisible()
})

test('the sales user cannot open gross profit or purchase reports', async ({ page }) => {
  await login(page, U.sadSales)
  for (const path of ['/reports/gross-profit', '/reports/purchase-analysis', '/txn/grn']) {
    await page.goto(path)
    await expect(page.getByRole('heading', { name: 'Access Denied' })).toBeVisible()
  }
  await page.goto('/reports/sales-analysis')
  await expect(page.getByRole('heading', { name: /sales analysis/i })).toBeVisible()
})

test('the accountant reads transactions but cannot create invoices', async ({ page }) => {
  await login(page, U.sadAccounts)
  await page.goto('/txn/sales-invoices')
  await expect(page.getByRole('heading', { name: /sales invoices?/i })).toBeVisible()
  await expect(page.getByRole('row').nth(1)).toBeVisible()
  await expect(page.getByRole('link', { name: /new invoice/i })).toHaveCount(0)
})

test('only the Super Admin sees the Shops screen', async ({ page }) => {
  await login(page, U.sadAdmin)
  await expect(page.getByRole('navigation').getByRole('link', { name: 'Shops' })).toHaveCount(0)
  await page.goto('/system/shops')
  await expect(page.getByRole('heading', { name: 'Access Denied' })).toBeVisible()
})
