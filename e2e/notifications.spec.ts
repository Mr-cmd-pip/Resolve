import { expect, test, type Page } from '@playwright/test'
import { INC, nav, openTicket, signInDemo, switchTo } from './helpers'

// Phase 3C: in-app notifications (demo mode; the database triggers are proven in supabase/tests/notifications.test.ts).
const bell = (page: Page, n?: number) => page.getByRole('button', { name: n === undefined ? /^Notifications/ : n === 0 ? 'Notifications' : `Notifications, ${n} unread` })
const comment = async (page: Page, text: string) => { await page.getByLabel(/Comment \(visible/).fill(text); await page.getByRole('button', { name: 'Send comment' }).click() }

test.describe('notifications', () => {
  test('44 an approver is told when a request needs them, and the notification opens the approvals tab', async ({ page }) => {
    await signInDemo(page, 'Emma Larsen')
    await nav(page, 'Catalog').click(); await page.getByRole('button', { name: /Request.*New laptop/ }).click()
    const d = page.getByRole('dialog'); await d.getByLabel('Model').selectOption('MacBook Air'); await d.getByLabel('Needed by').fill('2027-01-15'); await d.getByLabel('Business justification').fill('Replacement')
    await d.getByRole('button', { name: 'Submit request' }).click()
    await expect(bell(page, 0)).toBeVisible() // you are never told about what you just did
    await switchTo(page, 'Gwen Tan')
    await expect(bell(page, 1)).toBeVisible()
    await bell(page).click()
    await expect(page.getByText('REQ0000001: needs your approval')).toBeVisible()
    await page.getByText('REQ0000001: needs your approval').click()
    await expect(page.getByRole('button', { name: /Approve REQ0000001/ })).toBeVisible()
    await expect(bell(page, 0)).toBeVisible() // opening it marked it read
  })

  test('45 a staff reply notifies the requester and opens the ticket; a work note notifies nobody', async ({ page }) => {
    await signInDemo(page, 'Ben Okoro'); await nav(page, 'Incidents').click(); await openTicket(page, INC(1))
    await comment(page, 'Please send the client log')
    await page.getByRole('tab', { name: /Work note/ }).click()
    await page.getByLabel(/Internal work note/).fill('Customer is on a flaky line'); await page.getByRole('button', { name: 'Add work note' }).click()
    await expect(page.getByRole('region', { name: 'Activity' })).toContainText('Customer is on a flaky line')
    await switchTo(page, 'Emma Larsen')
    await expect(bell(page, 1)).toBeVisible() // one, not two: the work note was not notified
    await bell(page).click(); await expect(page.getByText(`${INC(1)}: new reply`)).toBeVisible()
    await page.getByText(`${INC(1)}: new reply`).click()
    await expect(page.getByRole('region', { name: 'Activity' })).toContainText('Please send the client log') // the ticket opened, with the reply in it
  })

  test('46 replying on your own ticket tells the assignee, not you; unrelated people get nothing', async ({ page }) => {
    await signInDemo(page, 'Emma Larsen'); await openTicket(page, INC(1)); await comment(page, 'Still dropping')
    await expect(bell(page, 0)).toBeVisible()
    await switchTo(page, 'Ben Okoro'); await expect(bell(page, 1)).toBeVisible()
    await switchTo(page, 'Raj Patel'); await expect(bell(page, 0)).toBeVisible()
  })

  test('47 mark all as read clears the count; the page says so when there is nothing', async ({ page }) => {
    await signInDemo(page, 'Emma Larsen'); await openTicket(page, INC(1)); await comment(page, 'Still dropping')
    await switchTo(page, 'Ben Okoro'); await bell(page).click()
    await page.getByRole('button', { name: 'Mark all as read' }).click()
    await expect(bell(page, 0)).toBeVisible()
    await expect(page.getByRole('button', { name: 'Mark all as read' })).toBeDisabled()
  })

  test('48 moving the demo clock past a deadline raises one SLA notification for the assignee', async ({ page }) => {
    await signInDemo(page, 'Alex Admin')
    for (let k = 0; k < 4; k++) await page.getByRole('button', { name: '+4h' }).click()
    await switchTo(page, 'Ben Okoro'); await bell(page).click()
    await expect(page.getByText(/SLA (breached|is at risk)/).first()).toBeVisible()
    const first = await page.getByText(/SLA (breached|is at risk)/).count()
    await switchTo(page, 'Alex Admin'); await page.getByRole('button', { name: '+4h' }).click(); await switchTo(page, 'Ben Okoro'); await bell(page).click()
    await expect(page.getByText(/SLA (breached|is at risk)/).first()).toBeVisible()
    expect(await page.getByText(/SLA (breached|is at risk)/).count()).toBeGreaterThanOrEqual(first) // later ticks may add new ones, never repeat the same one
    const bodies = await page.getByText(/SLA (breached|is at risk)/).allTextContents(); expect(new Set(bodies).size).toBe(bodies.length)
  })
})
