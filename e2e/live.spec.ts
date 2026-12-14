import { expect, test } from '@playwright/test'

// Opt-in: runs against the real Supabase project in .env.local with the seeded demo users. READ-ONLY (sign in, look, sign out).
// E2E_LIVE=1 DEMO_PASSWORD='…' npx playwright test e2e/live.spec.ts
const pw = process.env.DEMO_PASSWORD
test.skip(!process.env.E2E_LIVE || !pw, 'set E2E_LIVE=1 and DEMO_PASSWORD to run against the live project')

async function login(page: import('@playwright/test').Page, who: string) {
  await page.goto('/')
  await page.getByLabel('Email').fill(`${who}.demo@example.com`)
  await page.getByLabel('Password').fill(pw!)
  await page.getByRole('button', { name: 'Sign in' }).click()
}

test('wrong password is refused without revealing which part was wrong', async ({ page }) => {
  await page.goto('/')
  await page.getByLabel('Email').fill('emma.demo@example.com'); await page.getByLabel('Password').fill('definitely-wrong-password')
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByRole('alert')).toContainText(/invalid email or password/i)
})

test('organisation isolation: a Globex requester sees Globex tickets and none of Acme\'s', async ({ page }) => {
  await login(page, 'zed')
  await expect(page.getByRole('heading', { name: 'My tickets' })).toBeVisible()
  await expect(page.getByText('Globex badge reader offline')).toBeVisible() // their own organisation's ticket
  for (const acme of ['VPN drops', 'finance drive', 'Laptop battery', 'Printer queue']) await expect(page.getByText(acme)).toHaveCount(0)
  await page.getByLabel('Global search').fill('VPN') // search is scoped too
  await page.waitForTimeout(600)
  await expect(page.getByRole('button', { name: /VPN/ })).toHaveCount(0)
})

test('an Acme requester sees their tickets and staff navigation is absent', async ({ page }) => {
  await login(page, 'emma')
  await expect(page.getByRole('heading', { name: 'My tickets' })).toBeVisible()
  await expect(page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Incidents', exact: true })).toHaveCount(0)
})
