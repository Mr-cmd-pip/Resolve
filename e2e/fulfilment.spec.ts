import { expect, test, type Page } from '@playwright/test'
import { nav, signInDemo, switchTo, type Persona } from './helpers'

// Phase 3B: approvals and fulfilment (demo mode; the database rules are proven in supabase/tests/fulfillment.test.ts).
const dialog = (page: Page) => page.getByRole('dialog')
const request = async (page: Page, item: string, fill?: (d: ReturnType<Page['getByRole']>) => Promise<void>) => {
  await nav(page, 'Catalog').click(); await page.getByRole('button', { name: new RegExp(`Request.*${item}`) }).click()
  if (fill) await fill(dialog(page))
  await dialog(page).getByRole('button', { name: 'Submit request' }).click()
}
const laptop = (d: ReturnType<Page['getByRole']>) => d.getByLabel('Model').selectOption('MacBook Air').then(() => d.getByLabel('Needed by').fill('2027-01-15')).then(() => d.getByLabel('Business justification').fill('Replacement'))
const open = async (page: Page, tab?: string) => { await nav(page, 'Requests').click(); if (tab) await page.getByRole('button', { name: new RegExp(`^${tab}`) }).click() }
const as = async (page: Page, who: Persona) => switchTo(page, who)

test.describe('approvals and fulfilment', () => {
  test('38 approve → task → done: the request moves through every state the requester can see', async ({ page }) => {
    await signInDemo(page, 'Emma Larsen'); await request(page, 'New laptop', laptop)
    await open(page); await expect(page.getByText('waiting for approval')).toBeVisible()
    await as(page, 'Gwen Tan'); await open(page)
    await expect(page.getByRole('button', { name: 'Approvals (1)' })).toBeVisible()
    await page.getByRole('button', { name: /Approvals/ }).click()
    await expect(page.getByText('MacBook Air')).toBeVisible() // the approver sees what is being approved
    await page.getByRole('button', { name: /Approve REQ0000001/ }).click()
    await page.getByRole('button', { name: 'Tasks', exact: true }).click()
    await page.getByRole('button', { name: /Start REQ0000001/ }).click()
    await page.getByRole('button', { name: /Mark done REQ0000001/ }).click()
    await as(page, 'Emma Larsen'); await open(page); await expect(page.getByText('closed', { exact: true })).toBeVisible()
  })

  test('39 rejecting needs a reason, and the requester is shown it', async ({ page }) => {
    await signInDemo(page, 'Emma Larsen'); await request(page, 'New laptop', laptop)
    await as(page, 'Gwen Tan'); await open(page, 'Approvals')
    await page.getByRole('button', { name: /Reject REQ0000001/ }).click()
    await dialog(page).getByRole('button', { name: 'Reject request' }).click()
    await expect(dialog(page).getByRole('alert')).toHaveText('A reason is required to reject a request')
    await dialog(page).getByLabel(/Reason/).fill('Over budget this quarter'); await dialog(page).getByRole('button', { name: 'Reject request' }).click()
    await as(page, 'Emma Larsen'); await open(page); await page.locator('summary').filter({ hasText: 'REQ0000001' }).click()
    await expect(page.getByText('Over budget this quarter')).toBeVisible()
  })

  test('40 the requester can cancel before approval; the approver is no longer asked', async ({ page }) => {
    await signInDemo(page, 'Emma Larsen'); await request(page, 'New laptop', laptop)
    await open(page); await page.locator('summary').filter({ hasText: 'REQ0000001' }).click()
    await page.getByRole('button', { name: /Cancel request REQ0000001/ }).click()
    await dialog(page).getByLabel(/Reason/).fill('Found one'); await dialog(page).getByRole('button', { name: 'Cancel request' }).click()
    await expect(page.getByText('cancelled', { exact: true })).toBeVisible()
    await as(page, 'Gwen Tan'); await open(page)
    await expect(page.getByRole('button', { name: 'Approvals', exact: true })).toBeVisible() // no "(1)": nothing waiting
  })

  test('41 an item without approval goes straight to its group; other groups do not see the task', async ({ page }) => {
    await signInDemo(page, 'Emma Larsen'); await request(page, 'Software installation', (d) => d.getByLabel('Application').fill('Figma'))
    await open(page); await expect(page.getByText('being fulfilled')).toBeVisible()
    await as(page, 'Ben Okoro'); await open(page, 'Tasks'); await expect(page.getByText('No tasks for your groups.')).toBeVisible()
    await as(page, 'Ana Ruiz'); await open(page, 'Tasks'); await expect(page.getByText('Software installation').first()).toBeVisible()
  })

  test('42 fails closed: when nobody else could approve, the request is refused and nothing is created', async ({ page }) => {
    await signInDemo(page, 'Alex Admin'); await nav(page, 'Catalog').click(); await page.getByRole('button', { name: /Manage catalog/ }).click()
    await page.getByRole('button', { name: 'New item' }).click()
    await dialog(page).getByLabel('Name *').fill('Restricted system access'); await dialog(page).getByLabel('Fulfillment group').selectOption({ label: 'Security Operations' })
    await dialog(page).getByLabel('Requires approval').check(); await dialog(page).getByRole('button', { name: 'Create item' }).click()
    await request(page, 'Restricted system access') // Security Operations has no manager and Alex is the only administrator
    await expect(dialog(page).getByRole('alert')).toHaveText('No approver is available for this service')
    await dialog(page).getByRole('button', { name: 'Cancel' }).click()
    await open(page); await expect(page.getByText('No requests yet')).toBeVisible()
  })

  test('43 nobody approves their own request: a group manager asking for their own group\'s item goes to the administrator', async ({ page }) => {
    await signInDemo(page, 'Gwen Tan'); await request(page, 'New laptop', laptop)
    await open(page, 'Approvals'); await expect(page.getByText('Nothing is waiting for your approval.')).toBeVisible()
    await as(page, 'Alex Admin'); await open(page); await expect(page.getByRole('button', { name: 'Approvals (1)' })).toBeVisible()
  })
})
