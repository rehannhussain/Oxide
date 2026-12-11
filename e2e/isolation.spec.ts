import { expect, test } from '@playwright/test'
import { apiAs, login, serviceClient, U } from './helpers'

async function sadDraftInvoice() {
  const db = serviceClient()
  const { data: shop } = await db.from('shops').select('id').eq('code', 'SAD').single()
  const { data } = await db.from('sales_invoice_header').select('id, doc_no').eq('shop_id', shop!.id).eq('status', 'draft').limit(1).single()
  return data!
}

test('a Shop B user cannot open a Shop A invoice by its URL', async ({ page }) => {
  const inv = await sadDraftInvoice()
  await login(page, U.gulAdmin)
  await page.goto(`/txn/sales-invoices/${inv.id}`)
  await expect(page.getByText(/Invoice not found/)).toBeVisible()
  await expect(page.getByText(inv.doc_no)).toHaveCount(0)
})

test('Shop B lists show no Shop A records', async ({ page }) => {
  await login(page, U.gulAdmin)
  await page.goto('/masters/items')
  await expect(page.getByText('AP-FLT-01')).toBeVisible()
  await expect(page.getByText('LAP-001')).toHaveCount(0)
  await page.goto('/masters/customers')
  await expect(page.getByText('Bilal Motors Workshop')).toBeVisible()
  await expect(page.getByText('Bright Solutions Pvt Ltd')).toHaveCount(0)
})

test('through the API, Shop B can neither read nor change Shop A data', async () => {
  const gul = await apiAs(U.gulAdmin)
  const inv = await sadDraftInvoice()
  for (const table of ['items', 'customers', 'suppliers', 'sales_invoice_header', 'grn_header', 'stock_balance', 'party_ledger', 'assistant_log']) {
    const { data, error } = await gul.from(table).select('shop_id')
    expect(error, table).toBeNull()
    const shops = new Set((data ?? []).map((r) => r.shop_id))
    expect(shops.size, `${table} rows come from one shop only`).toBeLessThanOrEqual(1)
  }
  const { data: read } = await gul.from('sales_invoice_header').select('id').eq('id', inv.id)
  expect(read).toEqual([])
  const { data: upd } = await gul.from('sales_invoice_header').update({ remarks: 'hacked' }).eq('id', inv.id).select()
  expect(upd ?? []).toEqual([])
  const post = await gul.rpc('post_sales_invoice', { p_id: inv.id })
  expect(post.error).not.toBeNull()
  const { data: after } = await serviceClient().from('sales_invoice_header').select('status, remarks').eq('id', inv.id).single()
  expect(after!.status).toBe('draft')
  expect(after!.remarks).not.toBe('hacked')
})
