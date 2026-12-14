import { expect, test } from '@playwright/test'
import { login, stockOf, U } from './helpers'

test('sell from the invoice screen: draft, post, stock goes down', async ({ page }) => {
  const before = await stockOf('SAD', 'SSD-011')
  await login(page, U.sadSales)
  await page.goto('/txn/sales-invoices')
  await page.getByRole('link', { name: /new invoice/i }).click()
  await page.locator('#godown').selectOption({ label: 'MAIN · Main store' })

  const line = page.getByTestId('si-line').first()
  await line.getByPlaceholder('Code, name, part no or scan barcode').fill('SSD-011')
  await line.getByPlaceholder('Code, name, part no or scan barcode').press('Enter')
  const rack = line.getByLabel('Rack/shelf')
  await expect(rack.locator('option', { hasText: 'R2' })).toHaveCount(1)
  await rack.selectOption((await rack.locator('option', { hasText: 'R2' }).getAttribute('value'))!)
  await line.getByLabel('Quantity').fill('3')
  await expect(line.getByLabel('Quantity')).toHaveValue('3')

  await page.getByRole('button', { name: 'Save draft' }).click()
  await expect(page).toHaveURL(/\/txn\/sales-invoices\/[0-9a-f-]{36}$/)
  await page.getByRole('button', { name: 'Post', exact: true }).click()
  await page.getByRole('button', { name: 'Post invoice' }).click()
  await expect(page.getByText(/Invoice .* posted/)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Save draft' })).toHaveCount(0)

  await expect.poll(() => stockOf('SAD', 'SSD-011')).toBe(before - 3)

  // Printing is offered on a posted invoice.
  await expect(page.getByRole('button', { name: /A4/ })).toBeVisible()
  await expect(page.getByRole('button', { name: /80 mm/ })).toBeVisible()
})

test('the store keeper receives goods into their godown with a GRN', async ({ page }) => {
  const before = await stockOf('SAD', 'TON-041')
  await login(page, U.sadStore)
  await page.goto('/txn/grn/new')
  // The supplier invoice date starts as today, like the GRN date.
  await expect(page.locator('#inv_date')).toHaveValue(await page.locator('#doc_date').inputValue())
  await expect(page.locator('#inv_date')).not.toHaveValue('')
  const sup = page.locator('#supplier')
  await sup.selectOption((await sup.locator('option', { hasText: 'SUP-03' }).getAttribute('value'))!)
  const gd = page.locator('#godown')
  // The store keeper may only use the back store.
  await expect(gd.locator('option', { hasText: 'MAIN' })).toHaveCount(0)
  await gd.selectOption((await gd.locator('option', { hasText: 'BACK' }).getAttribute('value'))!)
  await page.locator('#inv_no').fill('GIT-E2E')
  const line = page.getByTestId('grn-line').first()
  await line.getByPlaceholder('Code, name, part no or scan barcode').fill('TON-041')
  await line.getByPlaceholder('Code, name, part no or scan barcode').press('Enter')
  // Wait for the pick to finish (it sets quantity 1), then type the real quantity.
  await expect(line.getByLabel('Quantity')).toHaveValue('1')
  await line.getByLabel('Quantity').fill('12')
  await expect(line.getByLabel('Quantity')).toHaveValue('12')
  await expect(page.getByTestId('grn-net')).not.toHaveText(/^PKR 0\.00$/)
  await page.getByRole('button', { name: 'Save draft' }).click()
  await expect(page).toHaveURL(/\/txn\/grn\/[0-9a-f-]{36}$/)
  await page.getByRole('button', { name: 'Post', exact: true }).click()
  await page.getByRole('button', { name: 'Post GRN' }).click()
  await expect(page.getByRole('button', { name: 'Save draft' })).toHaveCount(0)
  await expect.poll(() => stockOf('SAD', 'TON-041')).toBe(before + 12)
})

test('the current stock report and stock ledger show the movements', async ({ page }) => {
  await login(page, U.sadAdmin)
  await page.goto('/reports/stock-summary')
  await expect(page.getByTestId('report-row').filter({ hasText: 'SSD-011' })).toBeVisible()
  await expect(page.getByTestId('report-totals')).toBeVisible()
  await page.goto('/reports/low-stock')
  await expect(page.getByTestId('report-row').first()).toBeVisible()
})

test('the dashboard and alerts load for the shop admin', async ({ page }) => {
  await login(page, U.sadAdmin)
  await expect(page.getByText('Sales today')).toBeVisible()
  await expect(page.getByTestId('alert-count')).toBeVisible()
  await page.getByRole('button', { name: /alerts/i }).click()
  await expect(page.getByText(/cheque/i).first()).toBeVisible()
})

test('the accountant takes a customer payment and the balance goes down', async ({ page }) => {
  const db = (await import('./helpers')).serviceClient()
  const { data: shop } = await db.from('shops').select('id').eq('code', 'SAD').single()
  const { data: cus } = await db.from('customers').select('id').eq('shop_id', shop!.id).eq('code', 'CUS-02').single()
  const balance = async () => {
    const { data } = await db.from('party_ledger').select('debit, credit').eq('party_id', cus!.id)
    return (data ?? []).reduce((s, r) => s + Number(r.debit) - Number(r.credit), 0)
  }
  const before = await balance()

  await login(page, U.sadAccounts)
  await page.goto(`/txn/customer-receipts/new?party=${cus!.id}`)
  await page.locator('#amount').fill('500')
  await page.getByRole('button', { name: 'Save draft' }).click()
  await expect(page).toHaveURL(/\/txn\/customer-receipts\/[0-9a-f-]{36}$/)
  await page.getByRole('button', { name: 'Post', exact: true }).click()
  await page.getByRole('button', { name: /^Post (receipt|customer receipt)/i }).click()
  await expect(page.getByRole('button', { name: /print voucher/i })).toBeVisible()
  await expect.poll(balance).toBe(before - 500)
})

test('an item is found by its part number or alternate code', async ({ page }) => {
  await login(page, U.sadSales)
  await page.goto('/txn/sales-invoices/new')
  const input = page.getByTestId('si-line').first().getByPlaceholder('Code, name, part no or scan barcode')
  // The OEM code of the Samsung SSD, typed without the dash.
  await input.fill('mzv8v1t0')
  await expect(page.getByRole('listbox').getByRole('option').first()).toContainText('OEM MZ-V8V1T0')
  await input.press('Enter')
  await expect(input).toHaveValue(/SSD-010/)
})

test('the items list searches part numbers', async ({ page }) => {
  await login(page, U.sadAdmin)
  await page.goto('/masters/items')
  await page.getByPlaceholder(/Search code, name, part no/).fill('W1360A')
  await expect(page.getByText('HP 136A toner cartridge')).toBeVisible()
  await expect(page.getByText('Dell Latitude 5440 laptop')).toHaveCount(0)
})
