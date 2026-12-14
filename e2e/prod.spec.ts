import { expect, test } from '@playwright/test'
import { INC, nav, openTicket, signInDemo } from './helpers'

// Meaningful against the production build only (E2E_PROD=1): the dev server does not send vercel.json's headers.
test.skip(!process.env.E2E_PROD, 'run with npm run e2e:prod')

test('security headers are present and the CSP blocks nothing the app needs', async ({ page }) => {
  const violations: string[] = []
  page.on('console', (m) => { if (/content security policy|refused to/i.test(m.text())) violations.push(m.text()) })
  page.on('pageerror', (e) => violations.push(String(e)))
  const res = await page.goto('/')
  const h = res!.headers()
  expect(h['content-security-policy']).toContain("script-src 'self'")
  expect(h['content-security-policy']).toContain("frame-ancestors 'none'")
  expect(h['x-content-type-options']).toBe('nosniff'); expect(h['x-frame-options']).toBe('DENY')
  expect(h['strict-transport-security']).toContain('max-age=')
  expect(h['referrer-policy']).toBe('strict-origin-when-cross-origin')
  await signInDemo(page, 'Alex Admin') // dashboard (recharts), table, board (dnd-kit), ticket page, dialogs
  await expect(page.getByRole('heading', { name: 'Service desk' })).toBeVisible()
  await nav(page, 'Incidents').click()
  await page.getByRole('button', { name: 'Board', exact: true }).click()
  await page.getByLabel(`Move ${INC(5)} to`).selectOption('assigned')
  await expect(page.getByRole('dialog')).toBeVisible(); await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Table', exact: true }).click(); await openTicket(page, INC(1))
  await expect(page.getByRole('heading', { name: 'VPN drops every 10 minutes' })).toBeVisible()
  expect(violations).toEqual([])
})

test('deep links fall back to the app and static assets are cached immutably', async ({ page, request }) => {
  const r = await page.goto('/incidents/INC0000001'); expect(r!.status()).toBe(200)
  await expect(page.getByRole('heading', { name: 'Resolve' })).toBeVisible()
  const js = await page.evaluate(() => [...document.scripts].map((s) => s.src).find((s) => s.includes('/assets/'))!)
  expect((await request.get(js)).headers()['cache-control']).toContain('immutable')
  expect((await request.get('/og.png')).headers()['content-type']).toBe('image/png')
})

test('the bundle contains no secret key', async ({ request, page }) => {
  await page.goto('/')
  const js = await page.evaluate(() => [...document.scripts].map((s) => s.src).find((s) => s.includes('/assets/'))!)
  const text = await (await request.get(js)).text()
  expect(text).not.toMatch(/sb_secret_[A-Za-z0-9_]{10,}/)
  expect(text).not.toMatch(/eyJ[A-Za-z0-9_-]{30,}\.[A-Za-z0-9_-]{30,}\.[A-Za-z0-9_-]{20,}/) // any embedded JWT (anon or service-role)
})
