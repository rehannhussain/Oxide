import { expect, test, type Page } from '@playwright/test'
import { login, serviceClient, U } from './helpers'

// Runs against the mock model (scripts/mock-openrouter.mjs), which turns fixed phrasings into tool calls.
async function ask(page: Page, text: string) {
  const n = await page.getByTestId('msg-assistant').count()
  await page.getByRole('textbox', { name: 'Message' }).fill(text)
  await page.getByRole('button', { name: 'Send' }).click()
  const msg = page.getByTestId('msg-assistant').nth(n)
  await msg.waitFor()
  return msg
}

test('answers a stock question in English and in Roman Urdu', async ({ page }) => {
  await login(page, U.sadSales)
  await page.getByRole('button', { name: 'Ask the assistant' }).click()
  await expect(await ask(page, 'stock of dell laptop')).toContainText('LAP-001')
  await expect(await ask(page, 'samsung ssd ka stock kitna hai')).toContainText(/ka stock .* hai/)
})

test('saves a voice draft invoice and opens it; nothing is posted', async ({ page }) => {
  await login(page, U.sadSales)
  await page.getByRole('button', { name: 'Ask the assistant' }).click()
  await ask(page, 'sell 2 wireless mouse')
  const card = page.getByTestId('draft-card').last()
  await expect(card).toContainText('MOU-050')
  const docNo = (await card.locator('.font-mono').first().innerText()).trim()
  await card.getByRole('button', { name: /open draft/i }).click()
  await expect(page).toHaveURL(/\/txn\/sales-invoices\//)
  await expect(page.getByText(docNo).first()).toBeVisible()
  const { data } = await serviceClient().from('sales_invoice_header').select('status, created_by_voice').eq('doc_no', docNo).single()
  expect(data).toEqual({ status: 'draft', created_by_voice: true })
})

test('refuses to post and refuses what the role may not do', async ({ page }) => {
  await login(page, U.sadSales)
  await page.getByRole('button', { name: 'Ask the assistant' }).click()
  await expect(await ask(page, 'post SI-SAD-2026-00001')).toContainText(/cannot/i)
  await expect(await ask(page, 'receive 10 dell laptop from hafeez')).toContainText(/cannot/i)
})

test('a Shop B user cannot reach Shop A data through the assistant', async ({ page }) => {
  await login(page, U.gulAdmin)
  await page.getByRole('button', { name: 'Ask the assistant' }).click()
  await expect(await ask(page, 'stock of dell laptop')).toContainText(/could not find/i)
  await expect(await ask(page, 'stock of oil filter')).toContainText('AP-FLT-01')
})

test('opens a screen on request', async ({ page }) => {
  await login(page, U.sadSales)
  await page.getByRole('button', { name: 'Ask the assistant' }).click()
  await ask(page, 'open low stock')
  await expect(page).toHaveURL(/\/reports\/low-stock/)
})

test('the shop admin sees requests in the assistant log', async ({ page }) => {
  await login(page, U.sadAdmin)
  await page.goto('/admin/assistant-log')
  await expect(page.getByText('stock of dell laptop').first()).toBeVisible()
})
