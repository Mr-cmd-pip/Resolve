import { expect, test } from '@playwright/test'
import { INC, nav, openDemo, openTicket, pickPersona, rows, signInDemo, switchTo } from './helpers'

test.describe('requester', () => {
  test('01 requester login: sees only their own tickets and no staff navigation', async ({ page }) => {
    await signInDemo(page, 'Emma Larsen')
    await expect(page.getByRole('heading', { name: 'My tickets' })).toBeVisible()
    await expect(rows(page)).toHaveCount(4) // INC1, 3, 5, 7
    await expect(page.getByRole('button', { name: INC(2), exact: true })).toHaveCount(0) // Raj's ticket
    await expect(nav(page, 'Incidents')).toHaveCount(0)
    await expect(nav(page, 'Dashboard')).toHaveCount(0)
  })

  test('02 incident submission: server-side priority from impact × urgency, then visible in My tickets', async ({ page }) => {
    await signInDemo(page, 'Emma Larsen')
    await nav(page, 'Report issue').click()
    await page.getByLabel('What is wrong?').fill('Cannot reach the intranet')
    await page.getByLabel('Details').fill('Site times out since 9am')
    await page.getByLabel('Impact').selectOption({ label: 'High' })
    await page.getByLabel('Urgency').selectOption({ label: 'High' })
    await page.getByRole('button', { name: 'Report an issue' }).click()
    await expect(page.getByRole('heading', { name: 'Cannot reach the intranet' })).toBeVisible()
    await expect(page.getByText(INC(9), { exact: true })).toBeVisible()
    await expect(page.getByTitle('Priority P1')).toBeVisible()
    await page.getByRole('button', { name: 'Back' }).click()
    await expect(page.getByRole('button', { name: INC(9) })).toBeVisible()
  })

  test('03 knowledge suggestions appear while typing the summary', async ({ page }) => {
    await signInDemo(page, 'Emma Larsen')
    await nav(page, 'Report issue').click()
    await page.getByLabel('What is wrong?').fill('VPN keeps disconnecting')
    await expect(page.getByRole('status')).toContainText('Fixing VPN disconnects')
    await page.getByLabel('What is wrong?').fill('Something unrelated zzzz')
    await expect(page.getByRole('status')).toHaveCount(0)
  })

  test('04 credentials in a ticket are detected and block submission', async ({ page }) => {
    await signInDemo(page, 'Emma Larsen')
    await nav(page, 'Report issue').click()
    await page.getByLabel('What is wrong?').fill('Cannot log in')
    await page.getByLabel('Details').fill('my password: Hunter2! please help')
    await expect(page.getByRole('alert')).toContainText('Do not include passwords')
    await expect(page.getByRole('button', { name: 'Report an issue' })).toBeDisabled()
    await page.getByLabel('Details').fill('I forgot my login, please reset')
    await expect(page.getByRole('button', { name: 'Report an issue' })).toBeEnabled()
  })
})

test.describe('agent and admin', () => {
  test('05 agent login: staff dashboard and navigation', async ({ page }) => {
    await signInDemo(page, 'Ana Ruiz')
    await expect(page.getByRole('heading', { name: 'Service desk' })).toBeVisible()
    await expect(nav(page, 'Incidents')).toBeVisible()
    await expect(nav(page, 'My tickets')).toHaveCount(0)
  })

  test('06 incident filtering: status, priority, text and built-in views', async ({ page }) => {
    await signInDemo(page, 'Alex Admin')
    await nav(page, 'Incidents').click()
    await expect(rows(page)).toHaveCount(8)
    await page.locator('#pr').selectOption('P1')
    await expect(rows(page)).toHaveCount(1)
    await expect(page.getByRole('button', { name: INC(4) })).toBeVisible()
    await page.getByRole('button', { name: 'All', exact: true }).click()
    await expect(rows(page)).toHaveCount(8)
    await page.getByLabel('Search', { exact: true }).fill('printer')
    await expect(rows(page)).toHaveCount(1)
    await page.getByLabel('Search', { exact: true }).fill('')
    await page.getByRole('button', { name: 'Unassigned', exact: true }).click()
    await expect(rows(page)).toHaveCount(3) // INC2, INC5, INC7 have no assignee
    await expect(page.getByRole('button', { name: INC(1), exact: true })).toHaveCount(0)
    await page.getByRole('button', { name: 'All', exact: true }).click()
    await page.locator('#st').selectOption('resolved')
    await expect(rows(page)).toHaveCount(1)
  })

  test('07 group assignment', async ({ page }) => {
    await signInDemo(page, 'Alex Admin')
    await nav(page, 'Incidents').click(); await openTicket(page, INC(5))
    await expect(page.getByRole('region', { name: 'Details' })).toContainText('Unassigned')
    await page.getByLabel('Group', { exact: true }).selectOption({ label: 'IT Help Desk' })
    await expect(page.getByRole('region', { name: 'Details' })).toContainText('IT Help Desk')
  })

  test('08 agent assignment: only members of the group can be assigned', async ({ page }) => {
    await signInDemo(page, 'Alex Admin')
    await nav(page, 'Incidents').click(); await openTicket(page, INC(5))
    await page.getByLabel('Group', { exact: true }).selectOption({ label: 'IT Help Desk' })
    const options = await page.getByLabel('Assignee', { exact: true }).locator('option').allTextContents()
    expect(options).toContain('Ana Ruiz'); expect(options).not.toContain('Ben Okoro') // Ben is in Network Support
    await page.getByLabel('Assignee', { exact: true }).selectOption({ label: 'Ana Ruiz' })
    await expect(page.getByRole('region', { name: 'Details' })).toContainText('Ana Ruiz')
  })

  test('09 priority override requires a reason (in an accessible dialog, not a browser prompt)', async ({ page }) => {
    await signInDemo(page, 'Alex Admin')
    await nav(page, 'Incidents').click(); await openTicket(page, INC(5))
    const before = await page.getByLabel(/Priority/).inputValue()
    await page.getByLabel(/Priority/).selectOption('P5')
    const dlg = page.getByRole('dialog', { name: /Change priority/ })
    await expect(dlg).toBeVisible()
    await dlg.getByRole('button', { name: 'Cancel' }).click() // cancelled: unchanged
    await expect(dlg).toHaveCount(0)
    await expect(page.getByLabel(/Priority/)).toHaveValue(before)
    await page.getByLabel(/Priority/).selectOption('P5')
    await dlg.getByLabel(/Reason/).fill('   ')
    await dlg.getByRole('button', { name: 'Override priority' }).click()
    await expect(dlg.getByRole('alert')).toBeVisible() // blank reason refused, dialog stays open
    await dlg.getByLabel(/Reason/).fill('Battery already removed, risk contained')
    await dlg.getByRole('button', { name: 'Override priority' }).click()
    await expect(dlg).toHaveCount(0)
    await expect(page.getByTitle('Priority P5')).toBeVisible()
    await expect(page.getByRole('region', { name: 'Audit history' })).toContainText('P5')
  })

  test('10 lifecycle validation: invalid moves are not offered, required fields are enforced, closed is final', async ({ page }) => {
    await signInDemo(page, 'Alex Admin')
    await nav(page, 'Incidents').click(); await openTicket(page, INC(5)) // status: new
    const moves = await page.getByLabel('Move to').locator('option').allTextContents()
    expect(moves).toEqual(expect.arrayContaining(['Assigned', 'In progress', 'Cancelled']))
    expect(moves).not.toContain('Resolved'); expect(moves).not.toContain('Closed')
    await page.getByLabel('Move to').selectOption('assigned')
    await page.getByRole('button', { name: 'Apply' }).click()
    await expect(page.getByRole('alert')).toContainText(/group/i) // assigned needs a group
    await page.getByRole('button', { name: 'Back' }).click(); await openTicket(page, INC(8)) // closed
    await expect(page.getByRole('region', { name: 'Actions' })).toHaveCount(0)
  })
})

test.describe('ticket conversation, resolution and feedback', () => {
  test('11 public comments are visible to the requester and the agent', async ({ page }) => {
    await signInDemo(page, 'Emma Larsen')
    await openTicket(page, INC(1))
    await page.getByLabel(/Comment \(visible/).fill('I am on client version 5.2')
    await page.getByRole('button', { name: 'Send comment' }).click()
    await expect(page.getByRole('region', { name: 'Activity' })).toContainText('I am on client version 5.2')
    await switchTo(page, 'Ben Okoro')
    await nav(page, 'Incidents').click(); await openTicket(page, INC(1))
    await expect(page.getByRole('region', { name: 'Activity' })).toContainText('I am on client version 5.2')
  })

  test('12 private work notes never reach the requester', async ({ page }) => {
    await signInDemo(page, 'Emma Larsen')
    await openTicket(page, INC(1))
    await expect(page.getByRole('region', { name: 'Activity' })).not.toContainText('Gateway firmware') // seeded internal note
    await expect(page.getByRole('tab', { name: /Work note/ })).toHaveCount(0)
    await switchTo(page, 'Ben Okoro')
    await nav(page, 'Incidents').click(); await openTicket(page, INC(1))
    await expect(page.getByRole('region', { name: 'Activity' })).toContainText('Gateway firmware')
    await page.getByRole('tab', { name: /Work note/ }).click()
    await page.getByLabel(/Internal work note/).fill('Upgrade window booked Friday')
    await page.getByRole('button', { name: 'Add work note' }).click()
    await expect(page.getByRole('region', { name: 'Activity' })).toContainText('Upgrade window booked Friday')
    await switchTo(page, 'Emma Larsen'); await openTicket(page, INC(1))
    await expect(page.getByRole('region', { name: 'Activity' })).not.toContainText('Upgrade window booked Friday')
  })

  test('13 resolution requires a code and notes, then the ticket is resolved', async ({ page }) => {
    await signInDemo(page, 'Ben Okoro')
    await nav(page, 'Incidents').click(); await openTicket(page, INC(1))
    await page.getByLabel('Move to').selectOption('resolved')
    await page.getByRole('button', { name: 'Apply' }).click()
    await expect(page.getByRole('alert')).toBeVisible() // no code / notes yet
    await page.getByLabel('Resolution code').selectOption('fixed')
    await page.getByLabel('Resolution notes').fill('Upgraded gateway firmware')
    await page.getByRole('button', { name: 'Apply' }).click()
    await expect(page.getByText('Resolved', { exact: true }).first()).toBeVisible()
    await expect(page.getByText('Upgraded gateway firmware')).toBeVisible()
  })

  test('14 the requester can reopen a resolved ticket; others cannot', async ({ page }) => {
    await signInDemo(page, 'Emma Larsen')
    await openTicket(page, INC(1)) // not resolved: no reopen
    await expect(page.getByRole('button', { name: /Reopen/ })).toHaveCount(0)
    await switchTo(page, 'Raj Patel'); await openTicket(page, INC(6)) // resolved yesterday, Raj is the caller
    await page.getByRole('button', { name: /Reopen/ }).click()
    await expect(page.getByText('In progress', { exact: true }).first()).toBeVisible()
    await expect(page.getByRole('button', { name: /Reopen/ })).toHaveCount(0)
  })

  test('15 satisfaction rating can be given once', async ({ page }) => {
    await signInDemo(page, 'Raj Patel')
    await openTicket(page, INC(6))
    await page.getByRole('radio', { name: '4 stars' }).click()
    await expect(page.getByRole('radio', { name: '4 stars' })).toBeChecked()
    for (const r of await page.getByRole('radio').all()) await expect(r).toBeDisabled()
  })
})

test.describe('platform behaviour', () => {
  test('16 data persists after a refresh', async ({ page }) => {
    await signInDemo(page, 'Emma Larsen')
    await nav(page, 'Report issue').click()
    await page.getByLabel('What is wrong?').fill('Persistence check ticket')
    await page.getByRole('button', { name: 'Report an issue' }).click()
    await expect(page.getByRole('heading', { name: 'Persistence check ticket' })).toBeVisible()
    await page.reload()
    await pickPersona(page, 'Emma Larsen')
    await expect(page.getByText('Persistence check ticket')).toBeVisible()
    await expect(rows(page)).toHaveCount(5)
  })

  test('17 unauthorised access: unknown URLs show no data, requesters have no staff pages and no way to open others\' tickets', async ({ page }) => {
    await page.goto('/incidents/INC0000001') // SPA fallback: no router, no data without choosing an account
    await expect(page.getByText('Phishing email')).toHaveCount(0)
    await expect(page.getByRole('heading', { name: 'Resolve' })).toBeVisible()
    await openDemo(page); await pickPersona(page, 'Emma Larsen')
    await expect(nav(page, 'Incidents')).toHaveCount(0)
    await page.getByLabel('Global search').fill('Phishing') // Raj's ticket
    await page.waitForTimeout(500)
    await expect(page.getByRole('button', { name: INC(4) })).toHaveCount(0)
  })

  test('18 requester isolation: one requester never sees another requester\'s tickets (cross-organisation checks: DB tests + e2e/live.spec.ts)', async ({ page }) => {
    await signInDemo(page, 'Raj Patel')
    await expect(rows(page)).toHaveCount(4) // INC2, 4, 6, 8
    for (const n of [1, 3, 5, 7]) await expect(page.getByRole('button', { name: INC(n), exact: true })).toHaveCount(0)
    await page.getByLabel('Global search').fill('VPN drops')
    await page.waitForTimeout(500)
    await expect(page.getByRole('button', { name: /VPN drops/ })).toHaveCount(0)
  })

  test.describe('19 mobile navigation', () => {
    test.use({ viewport: { width: 390, height: 844 } })
    test('works on a phone-sized screen without sideways scrolling', async ({ page }) => {
      await signInDemo(page, 'Emma Larsen')
      for (const [label, heading] of [['Knowledge', 'Knowledge base'], ['Report issue', 'Report an issue'], ['My tickets', 'My tickets']] as const) {
        await nav(page, label).click()
        await expect(page.getByRole('heading', { name: heading })).toBeVisible()
      }
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
      expect(overflow).toBeLessThanOrEqual(1)
    })
  })

  test('20 error recovery: corrupted local data falls back to the seed; a refused action can be corrected and retried', async ({ page }) => {
    await page.addInitScript(() => { if (!sessionStorage.getItem('seeded-bad')) { localStorage.setItem('resolve-demo-v1', '{not json'); sessionStorage.setItem('seeded-bad', '1') } })
    await signInDemo(page, 'Emma Larsen') // app still starts
    await expect(rows(page)).toHaveCount(4)
    await switchTo(page, 'Ben Okoro')
    await nav(page, 'Incidents').click(); await openTicket(page, INC(1))
    await page.getByLabel('Move to').selectOption('resolved')
    await page.getByRole('button', { name: 'Apply' }).click()
    await expect(page.getByRole('alert')).toBeVisible()
    await page.getByLabel('Resolution code').selectOption('workaround')
    await page.getByLabel('Resolution notes').fill('Pinned the client to 5.1')
    await page.getByRole('button', { name: 'Apply' }).click()
    await expect(page.getByRole('alert')).toHaveCount(0)
    await expect(page.getByText('Pinned the client to 5.1')).toBeVisible()
  })
})
