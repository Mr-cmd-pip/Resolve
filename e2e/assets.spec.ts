import { expect, test, type Page } from '@playwright/test'
import { signInDemo, switchTo } from './helpers'

// Phase 3F (demo mode). The database rules are proven in supabase/tests/assets.test.ts.
const assets = async (page: Page) => { await page.getByRole('button', { name: 'Assets', exact: true }).click(); await expect(page.getByRole('heading', { name: 'Assets', exact: true })).toBeVisible() }
const row = (page: Page, name: string) => page.getByRole('row').filter({ has: page.getByRole('rowheader', { name }) })

test.describe('assets', () => {
  test('56 an administrator adds an asset, edits it, and retiring it is final', async ({ page }) => {
    await signInDemo(page, 'Alex Admin'); await assets(page)
    await page.getByRole('button', { name: 'Add asset' }).click()
    const d = page.getByRole('dialog'); await d.getByLabel('Name').fill('Laptop LT-0099'); await d.getByLabel(/Serial or license reference/).fill('DEMO-0099'); await d.getByRole('button', { name: 'Add asset' }).click()
    await expect(row(page, 'Laptop LT-0099')).toContainText('In stock')
    await page.getByRole('button', { name: 'Edit Laptop LT-0099' }).click()
    await page.getByRole('dialog').getByLabel('Status').selectOption('retired'); await expect(page.getByRole('dialog')).toContainText('Retiring is final')
    await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click()
    await expect(row(page, 'Laptop LT-0099')).toContainText('Retired')
    await page.getByRole('button', { name: 'Edit Laptop LT-0099' }).click(); await expect(page.getByRole('dialog').getByLabel('Status')).toBeDisabled()
  })

  test('57 a credential in a serial is refused with the database wording', async ({ page }) => {
    await signInDemo(page, 'Alex Admin'); await assets(page); await page.getByRole('button', { name: 'Add asset' }).click()
    const d = page.getByRole('dialog'); await d.getByLabel('Name').fill('License'); await d.getByLabel(/Serial or license reference/).fill('password: hunter2'); await d.getByRole('button', { name: 'Add asset' }).click()
    await expect(d.getByRole('alert')).toContainText('Do not include passwords')
  })

  test('58 an agent assigns an asset in stock, the holder sees it as My assets, and returning removes it', async ({ page }) => {
    await signInDemo(page, 'Ana Ruiz'); await assets(page)
    await expect(page.getByRole('button', { name: 'Add asset' })).toHaveCount(0); await expect(page.getByRole('button', { name: /^Edit / })).toHaveCount(0) // agents cannot create or edit
    await page.getByRole('button', { name: 'Assign Laptop LT-0002' }).click()
    await page.getByRole('dialog').getByLabel('Assign to').selectOption({ label: 'Raj Patel' }); await page.getByRole('dialog').getByRole('button', { name: 'Assign' }).click()
    await expect(row(page, 'Laptop LT-0002')).toContainText('In use'); await expect(row(page, 'Laptop LT-0002')).toContainText('Raj Patel')
    await switchTo(page, 'Raj Patel'); await page.getByRole('button', { name: 'My assets' }).click()
    await expect(page.getByRole('heading', { name: 'My assets' })).toBeVisible(); await expect(row(page, 'Laptop LT-0002')).toBeVisible(); await expect(page.getByRole('rowheader', { name: 'Laptop LT-0001' })).toHaveCount(0)
    await switchTo(page, 'Ana Ruiz'); await assets(page); await page.getByRole('button', { name: 'Return Laptop LT-0002 to stock' }).click()
    await expect(row(page, 'Laptop LT-0002')).toContainText('In stock')
    await switchTo(page, 'Raj Patel'); await page.getByRole('button', { name: 'My assets' }).click(); await expect(page.getByText('You have no assets assigned.')).toBeVisible()
  })

  test('59 an asset that is in use is not offered for assignment, and a requester sees only their own', async ({ page }) => {
    await signInDemo(page, 'Ana Ruiz'); await assets(page)
    await expect(page.getByRole('button', { name: 'Assign Laptop LT-0001' })).toHaveCount(0); await expect(page.getByRole('button', { name: 'Return Laptop LT-0001 to stock' })).toBeVisible()
    await switchTo(page, 'Emma Larsen'); await page.getByRole('button', { name: 'My assets' }).click()
    await expect(page.getByRole('rowheader', { name: 'Laptop LT-0001' })).toBeVisible(); await expect(page.getByRole('rowheader', { name: 'Laptop LT-0002' })).toHaveCount(0)
  })
})
