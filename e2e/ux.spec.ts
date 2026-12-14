import { expect, test, type Page } from '@playwright/test'
import { INC, nav, openTicket, rows, signInDemo } from './helpers'

const board = async (page: Page) => { await signInDemo(page, 'Alex Admin'); await nav(page, 'Incidents').click(); await page.getByRole('button', { name: 'Board', exact: true }).click() }
const col = (page: Page, name: string) => page.getByRole('region', { name })
const card = (page: Page, n: number) => page.getByRole('button', { name: INC(n), exact: false }).first()
async function drag(page: Page, from: ReturnType<Page['locator']>, to: ReturnType<Page['locator']>) {
  const a = (await from.boundingBox())!, b = (await to.boundingBox())!
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2); await page.mouse.down()
  await page.mouse.move(a.x + a.width / 2 + 10, a.y + 10, { steps: 4 })
  await page.mouse.move(b.x + b.width / 2, b.y + 60, { steps: 12 }); await page.mouse.up()
}

test.describe('Kanban board', () => {
  test('21 only lifecycle-valid columns are offered; the move list never offers an invalid state', async ({ page }) => {
    await board(page)
    const opts = await page.getByLabel(`Move ${INC(5)} to`).locator('option').allTextContents() // INC5 is "new"
    expect(opts).toEqual(['Move to…', 'assigned', 'in progress'])
    const resolvedOpts = await page.getByLabel(`Move ${INC(6)} to`).locator('option').allTextContents() // INC6 is resolved
    expect(resolvedOpts).toEqual(['Move to…', 'in progress'])
  })

  test('22 keyboard alternative: "Move to" changes status, announces it, and asks for missing data', async ({ page }) => {
    await board(page)
    await page.getByLabel(`Move ${INC(5)} to`).selectOption('in_progress')
    await expect(col(page, 'in progress').getByText(INC(5))).toBeVisible()
    await expect(page.getByRole('status').filter({ hasText: 'moved to in progress' })).toHaveCount(1)
    await page.getByLabel(`Move ${INC(5)} to`).selectOption('resolved')
    const dlg = page.getByRole('dialog', { name: new RegExp(`Move ${INC(5)} to resolved`) })
    await dlg.getByRole('button', { name: 'Move ticket' }).click() // required fields empty: nothing happens
    await expect(col(page, 'in progress').getByText(INC(5))).toBeVisible()
    await dlg.getByLabel(/Resolution code/).selectOption('fixed')
    await dlg.getByLabel(/Resolution notes/).fill('Battery replaced under warranty')
    await dlg.getByRole('button', { name: 'Move ticket' }).click()
    await expect(col(page, 'resolved').getByText(INC(5))).toBeVisible()
  })

  test('23 dragging with the mouse works for a valid column and is refused for an invalid one', async ({ page }) => {
    await board(page)
    const handle = page.getByRole('button', { name: `Drag ${INC(7)}` })
    await drag(page, handle, col(page, 'resolved')) // new -> resolved is not allowed
    await expect(col(page, 'new').getByText(INC(7))).toBeVisible()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await drag(page, handle, col(page, 'in progress')) // new -> in progress is allowed
    await expect(col(page, 'in progress').getByText(INC(7))).toBeVisible()
  })

  test('24 dragging to "assigned" without a group asks for the group instead of failing', async ({ page }) => {
    await board(page)
    await drag(page, page.getByRole('button', { name: `Drag ${INC(7)}` }), col(page, 'assigned'))
    const dlg = page.getByRole('dialog', { name: new RegExp(`Move ${INC(7)} to assigned`) })
    await expect(dlg).toBeVisible()
    await dlg.getByLabel(/Assignment group/).selectOption({ label: 'Network Support' })
    await dlg.getByRole('button', { name: 'Move ticket' }).click()
    await expect(col(page, 'assigned').getByText(INC(7))).toBeVisible()
  })

  test('25 keyboard dragging: space lifts, arrow jumps to the next allowed column, space drops', async ({ page }) => {
    await board(page)
    await page.getByRole('button', { name: `Drag ${INC(7)}` }).focus()
    await page.keyboard.press('Space'); await page.keyboard.press('ArrowRight') // new -> assigned (group needed)
    await page.keyboard.press('ArrowRight') // -> in progress (on hold / resolved are not allowed from new, so they are skipped)
    await page.keyboard.press('Space')
    await expect(col(page, 'in progress').getByText(INC(7))).toBeVisible()
  })
})

test.describe('dialogs and flows', () => {
  test('26 closing a ticket needs confirmation; Escape cancels and focus returns to the button', async ({ page }) => {
    await signInDemo(page, 'Alex Admin')
    await nav(page, 'Incidents').click(); await openTicket(page, INC(6)) // resolved
    const btn = page.getByRole('button', { name: 'Close ticket' })
    await btn.click()
    await expect(page.getByRole('dialog', { name: `Close ${INC(6)}?` })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(page.getByText('Resolved', { exact: true }).first()).toBeVisible() // unchanged
    await expect(btn).toBeFocused()
    await btn.click(); await page.getByRole('dialog').getByRole('button', { name: 'Close ticket' }).click()
    await expect(page.getByText('Closed', { exact: true }).first()).toBeVisible()
  })

  test('27 cancelling a ticket asks for confirmation and shows the reason', async ({ page }) => {
    await signInDemo(page, 'Alex Admin')
    await nav(page, 'Incidents').click(); await openTicket(page, INC(7))
    await page.getByLabel('Move to').selectOption('cancelled')
    await page.getByLabel(/Cancellation reason/).fill('Duplicate of INC0000001')
    await page.getByRole('button', { name: 'Apply' }).click()
    const dlg = page.getByRole('dialog', { name: `Cancel ${INC(7)}?` })
    await expect(dlg).toContainText('Duplicate of INC0000001')
    await dlg.getByRole('button', { name: 'Cancel ticket' }).click()
    await expect(page.getByText('Cancelled', { exact: true }).first()).toBeVisible()
  })

  test('28 saving a view uses a dialog and the view can be re-applied', async ({ page }) => {
    await signInDemo(page, 'Alex Admin')
    await nav(page, 'Incidents').click()
    await page.locator('#pr').selectOption('P2')
    await page.getByRole('button', { name: 'Save view' }).click()
    await page.getByLabel('View name').fill('My P2s')
    await page.getByRole('dialog').getByRole('button', { name: 'Save view' }).click()
    await page.getByRole('button', { name: 'All', exact: true }).click()
    await page.getByRole('button', { name: 'My P2s' }).click()
    await expect(page.locator('#pr')).toHaveValue('P2')
  })

  test('29 dashboard tiles open the matching filtered queue; empty results offer a way out', async ({ page }) => {
    await signInDemo(page, 'Alex Admin')
    await page.getByRole('button', { name: /^1 Critical \(P1\)/ }).click()
    await expect(page.getByRole('heading', { name: 'Incidents' })).toBeVisible()
    await expect(page.locator('#pr')).toHaveValue('P1')
    await expect(rows(page)).toHaveCount(1)
    await page.getByLabel('Search', { exact: true }).fill('zzzz-nothing')
    await expect(page.getByText('No tickets match these filters.')).toBeVisible()
    await page.getByRole('button', { name: 'Clear filters' }).click()
    await expect(rows(page)).toHaveCount(8)
  })

  test('30 a requester with no tickets gets a helpful empty state', async ({ page }) => {
    await signInDemo(page, 'Emma Larsen')
    await page.getByLabel('Search', { exact: true }).fill('zzzz-nothing')
    await expect(page.getByText('No tickets match these filters.')).toBeVisible()
  })

  test('31 navigation moves focus to the page and a skip link exists; reset demo data asks first', async ({ page }) => {
    await signInDemo(page, 'Emma Larsen')
    await nav(page, 'Knowledge').click()
    await expect(page.locator('main')).toBeFocused()
    await expect(page).toHaveTitle(/Knowledge base · Resolve/)
    await page.keyboard.press('Tab')
    await expect(page.getByRole('link', { name: 'Skip to content' })).toBeAttached()
    await page.getByRole('button', { name: 'Sign out' }).click()
    await page.getByRole('button', { name: 'Reset demo data' }).click()
    await expect(page.getByRole('dialog', { name: 'Reset demo data?' })).toBeVisible()
    await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
  })
})
