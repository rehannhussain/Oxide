import { expect, test } from '@playwright/test'
import { login, U } from './helpers'

test('dashboard and assistant work on a phone', async ({ page }) => {
  await login(page, U.sadSales)
  await expect(page.getByText('Sales today')).toBeVisible()
  await page.getByRole('button', { name: 'Open menu' }).click()
  await expect(page.getByRole('link', { name: 'Sales Invoice' })).toBeVisible()
  await page.keyboard.press('Escape')
  await page.goto('/dashboard')
  await page.getByRole('button', { name: 'Ask the assistant' }).click()
  await page.getByRole('textbox', { name: 'Message' }).fill('stock of dell laptop')
  await page.getByRole('button', { name: 'Send' }).click()
  await expect(page.getByTestId('msg-assistant').first()).toContainText('LAP-001')
})
