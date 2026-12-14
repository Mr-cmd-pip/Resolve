import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { INC, nav, openDemo, openTicket, signInDemo } from './helpers'

// Automated WCAG 2.1 A/AA scan (axe-core). Automated tools catch roughly a third of accessibility problems:
// this is a floor, not proof of accessibility; keyboard and screen-reader behaviour are checked by hand/other specs.
const scan = async (page: Page, where: string) => {
  await page.waitForTimeout(250)
  const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()
  expect.soft(r.violations.map((v) => `${where}: ${v.id} (${v.nodes.length}) ${v.nodes[0]?.target.join(' ')} ${v.nodes[0]?.html.slice(0, 110)} :: ${(v.nodes[0]?.any[0]?.message ?? '').slice(0, 150)}`), where).toEqual([])
}

for (const scheme of ['light', 'dark'] as const) {
  test.describe(`axe, ${scheme} theme`, () => {
    test.use({ colorScheme: scheme })
    test.skip(({ browserName }) => browserName !== 'chromium', 'axe runs once, on Chromium')

    test('sign-in and demo picker', async ({ page }) => {
      await page.goto('/'); await scan(page, 'sign-in')
      await openDemo(page); await scan(page, 'demo picker')
    })
    test('requester screens', async ({ page }) => {
      await signInDemo(page, 'Emma Larsen'); await scan(page, 'my tickets')
      await nav(page, 'Report issue').click(); await scan(page, 'report issue')
      await nav(page, 'Knowledge').click(); await scan(page, 'knowledge')
      await page.getByRole('button', { name: /^Notifications/ }).click(); await scan(page, 'notifications (empty)')
      await nav(page, 'Catalog').click(); await scan(page, 'catalog')
      await page.getByRole('button', { name: /Request.*New laptop/ }).click(); await scan(page, 'request form dialog')
      await page.getByRole('button', { name: 'Submit request' }).click(); await scan(page, 'request form with error')
      await page.keyboard.press('Escape'); await nav(page, 'Requests').click(); await scan(page, 'my requests')
      await nav(page, 'My tickets').click(); await openTicket(page, INC(1)); await scan(page, 'requester ticket detail')
    })
    test('staff screens', async ({ page }) => {
      test.setTimeout(120_000) // about eight screens, each scanned by axe: close to the 30 s default on a busy machine
      await signInDemo(page, 'Alex Admin'); await scan(page, 'dashboard')
      await page.getByRole('button', { name: /^Notifications/ }).click(); await scan(page, 'notifications')
      await nav(page, 'Dashboard').click(); await page.getByRole('button', { name: 'Reports', exact: true }).click(); await expect(page.getByRole('region', { name: 'Open backlog' })).toBeVisible(); await scan(page, 'reports')
      await nav(page, 'Dashboard').click(); await page.getByRole('button', { name: 'Assets', exact: true }).click(); await expect(page.getByRole('heading', { name: 'Assets', exact: true })).toBeVisible(); await scan(page, 'assets')
      await nav(page, 'Dashboard').click(); await page.getByRole('button', { name: 'People', exact: true }).click(); await expect(page.getByRole('heading', { name: 'People', exact: true })).toBeVisible(); await scan(page, 'people')
      await page.getByRole('button', { name: 'Groups for Ana Ruiz' }).click(); await expect(page.getByRole('dialog')).toBeVisible(); await scan(page, 'people groups dialog'); await page.keyboard.press('Escape')
      await nav(page, 'Catalog').click(); await page.getByRole('button', { name: /Manage catalog/ }).click(); await scan(page, 'manage catalog')
      await page.getByRole('button', { name: /Edit.*New laptop/ }).click(); await scan(page, 'item editor dialog'); await page.keyboard.press('Escape')
      await nav(page, 'Requests').click(); await page.getByRole('button', { name: 'Approvals' }).click(); await scan(page, 'approvals'); await page.getByRole('button', { name: 'Tasks', exact: true }).click(); await scan(page, 'tasks')
      await nav(page, 'Incidents').click(); await scan(page, 'incident table')
      await page.getByRole('button', { name: 'Board', exact: true }).click(); await scan(page, 'board')
      await page.getByLabel(`Move ${INC(5)} to`).selectOption('assigned'); await scan(page, 'board dialog')
      await page.keyboard.press('Escape')
      await page.getByRole('button', { name: 'Table', exact: true }).click(); await openTicket(page, INC(5)); await scan(page, 'staff ticket detail')
      await page.getByLabel(/Priority/).selectOption('P5'); await scan(page, 'priority dialog')
    })
  })
}
