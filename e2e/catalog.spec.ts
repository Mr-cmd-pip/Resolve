import { expect, test, type Page } from '@playwright/test'
import { nav, signInDemo, switchTo } from './helpers'

// Phase 3A: service catalog and request submission (demo mode; the database rules are proven in supabase/tests/catalog.test.ts).
const openItem = async (page: Page, name: string) => { await nav(page, 'Catalog').click(); await page.getByRole('button', { name: new RegExp(`Request.*${name}`) }).click() }
const dialog = (page: Page) => page.getByRole('dialog')

test.describe('service catalog', () => {
  test('32 the catalog is grouped by category and every field kind renders as the right control', async ({ page }) => {
    await signInDemo(page, 'Emma Larsen'); await nav(page, 'Catalog').click()
    for (const c of ['Hardware', 'Access', 'Software']) await expect(page.getByRole('heading', { name: c, exact: true })).toBeVisible()
    await openItem(page, 'New laptop')
    await expect(dialog(page).getByLabel('Model')).toHaveJSProperty('tagName', 'SELECT')
    await expect(dialog(page).getByLabel('Needed by')).toHaveAttribute('type', 'date')
    await expect(dialog(page).getByLabel('Business justification')).toHaveJSProperty('tagName', 'TEXTAREA')
    await expect(dialog(page).getByLabel('Model')).toHaveAttribute('aria-required', 'true')
    await dialog(page).getByRole('button', { name: 'Cancel' }).click()
    await openItem(page, 'Monitor or keyboard')
    await expect(dialog(page).getByLabel('Delivered to my desk')).toHaveAttribute('type', 'checkbox')
  })

  test('33 required fields are enforced with a clear message; a valid form creates REQ0000001 that appears in My requests with its answers', async ({ page }) => {
    await signInDemo(page, 'Emma Larsen'); await openItem(page, 'New laptop')
    await dialog(page).getByRole('button', { name: 'Submit request' }).click()
    await expect(dialog(page).getByRole('alert')).toHaveText('Model is required')
    await dialog(page).getByLabel('Model').selectOption('MacBook Air')
    await dialog(page).getByRole('button', { name: 'Submit request' }).click()
    await expect(dialog(page).getByRole('alert')).toHaveText('Needed by is required')
    await dialog(page).getByLabel('Needed by').fill('2027-01-15')
    await dialog(page).getByLabel('Business justification').fill('Battery swelling, old one is a safety risk')
    await dialog(page).getByRole('button', { name: 'Submit request' }).click()
    await expect(page.getByRole('status').filter({ hasText: 'REQ0000001' })).toBeVisible()
    await page.getByRole('button', { name: 'View my requests' }).click()
    await expect(page.getByRole('heading', { name: 'My requests' })).toBeVisible()
    await page.locator('summary').filter({ hasText: 'REQ0000001' }).click()
    await expect(page.getByText('MacBook Air')).toBeVisible(); await expect(page.getByText('2027-01-15')).toBeVisible()
  })

  test('34 a request containing a credential is refused', async ({ page }) => {
    await signInDemo(page, 'Emma Larsen'); await openItem(page, 'VPN access')
    await dialog(page).getByLabel('Reason for remote access').fill('working from home, my password: hunter2')
    await dialog(page).getByRole('button', { name: 'Submit request' }).click()
    await expect(dialog(page).getByRole('alert')).toHaveText('Do not include passwords, keys or tokens in a request')
  })

  test('35 requests are private: another requester sees none of them; staff can see everyone\'s; requesters cannot manage the catalog', async ({ page }) => {
    await signInDemo(page, 'Emma Larsen'); await openItem(page, 'Software installation')
    await dialog(page).getByLabel('Application').fill('Figma'); await dialog(page).getByRole('button', { name: 'Submit request' }).click()
    await expect(page.getByRole('status').filter({ hasText: 'REQ0000001' })).toBeVisible()
    await expect(page.getByRole('button', { name: /Manage catalog/ })).toHaveCount(0)
    await switchTo(page, 'Raj Patel'); await nav(page, 'Requests').click()
    await expect(page.getByText('No requests yet')).toBeVisible(); await expect(page.getByText('Everyone\'s requests')).toHaveCount(0)
    await switchTo(page, 'Ana Ruiz'); await nav(page, 'Requests').click()
    await expect(page.getByText('No requests yet')).toBeVisible()
    await page.getByLabel('Everyone\'s requests').check()
    await expect(page.locator('summary').filter({ hasText: 'REQ0000001' })).toBeVisible(); await expect(page.getByText('Emma Larsen')).toBeVisible()
  })

  test('36 an admin can add an item and a field; requesters see it; switching it off removes it from the catalog', async ({ page }) => {
    await signInDemo(page, 'Alex Admin'); await nav(page, 'Catalog').click()
    await page.getByRole('button', { name: /Manage catalog/ }).click()
    await page.getByRole('button', { name: 'New item' }).click()
    await dialog(page).getByLabel('Name *').fill('Conference room booking'); await dialog(page).getByLabel('Category').fill('Facilities')
    await dialog(page).getByRole('button', { name: 'Create item' }).click()
    await page.getByRole('button', { name: /Edit.*Conference room booking/ }).click()
    await dialog(page).getByLabel('New field label').fill('Room'); await dialog(page).getByLabel('Type').selectOption('select')
    await dialog(page).getByLabel(/Options/).fill('Alpha, Beta'); await dialog(page).getByLabel('Required').check()
    await dialog(page).getByRole('button', { name: 'Add field' }).click()
    await expect(dialog(page).getByText('select, required: Alpha, Beta')).toBeVisible()
    await dialog(page).getByRole('button', { name: 'Close' }).click()
    await switchTo(page, 'Emma Larsen'); await openItem(page, 'Conference room booking')
    await expect(dialog(page).getByLabel('Room').locator('option')).toHaveText(['Choose…', 'Alpha', 'Beta'])
    await dialog(page).getByRole('button', { name: 'Cancel' }).click()
    await switchTo(page, 'Alex Admin'); await nav(page, 'Catalog').click(); await page.getByRole('button', { name: /Manage catalog/ }).click()
    await page.getByRole('button', { name: /Edit.*Conference room booking/ }).click()
    await dialog(page).getByLabel('Offered to requesters').uncheck(); await dialog(page).getByRole('button', { name: 'Save item' }).click()
    await dialog(page).getByRole('button', { name: 'Close' }).click()
    await switchTo(page, 'Emma Larsen'); await nav(page, 'Catalog').click()
    await expect(page.getByText('Conference room booking')).toHaveCount(0)
  })

  test('37 editing the form later does not rewrite a submitted request', async ({ page }) => {
    await signInDemo(page, 'Emma Larsen'); await openItem(page, 'Monitor or keyboard')
    await dialog(page).getByLabel('Item').selectOption('Monitor'); await dialog(page).getByRole('button', { name: 'Submit request' }).click()
    await expect(page.getByRole('status').filter({ hasText: 'REQ0000001' })).toBeVisible()
    await switchTo(page, 'Alex Admin'); await nav(page, 'Catalog').click(); await page.getByRole('button', { name: /Manage catalog/ }).click()
    await page.getByRole('button', { name: /Edit.*Monitor or keyboard/ }).click()
    await dialog(page).getByRole('button', { name: /Remove field Item/ }).click()
    await page.getByRole('button', { name: 'Remove', exact: true }).click()
    await dialog(page).first().getByRole('button', { name: 'Close' }).click()
    await switchTo(page, 'Emma Larsen'); await nav(page, 'Requests').click(); await page.locator('summary').filter({ hasText: 'REQ0000001' }).click()
    await expect(page.getByText('Monitor', { exact: true })).toBeVisible()
  })
})
