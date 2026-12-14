import { readFileSync } from 'node:fs'
import { test, expect, type Page } from '@playwright/test'
import { login, U } from './helpers'

// Every menu path, read from the nav source so new screens are covered too.
const nav = readFileSync(new URL('../src/lib/nav.ts', import.meta.url), 'utf8')
const shopPaths = [...nav.matchAll(/path: '(\/(?:dashboard|masters|txn|reports|admin)[^']*)'/g)].map((m) => m[1])
const systemPaths = [...nav.matchAll(/path: '(\/system\/[^']*)'/g)].map((m) => m[1])

/** Opens each path and fails on any API error (4xx/5xx from Supabase) or error text on screen. */
async function visitAll(page: Page, paths: string[]) {
  const failures: string[] = []
  page.on('response', (r) => {
    if (/\/(rest|functions)\/v1\//.test(r.url()) && r.status() >= 400) failures.push(`${r.status()} ${r.url()}`)
  })
  for (const p of paths) {
    await page.goto(p)
    await page.waitForLoadState('networkidle')
    await expect(page.getByText(/could not find a relationship|permission denied|schema cache/i), p).toHaveCount(0)
  }
  expect(failures, failures.join('\n')).toEqual([])
}

test('every shop screen opens without an API error', async ({ page }) => {
  test.setTimeout(180_000)
  expect(shopPaths.length).toBeGreaterThan(30)
  await login(page, U.sadAdmin)
  await visitAll(page, shopPaths)
})

test('Super Admin screens open without an API error', async ({ page }) => {
  await page.goto('/login')
  await page.getByLabel('Username').fill(U.owner[0])
  await page.locator('#password').fill(U.owner[1])
  await page.getByRole('button', { name: /sign in/i }).click()
  await page.waitForURL((u) => !u.pathname.startsWith('/login'))
  await visitAll(page, systemPaths)
})
