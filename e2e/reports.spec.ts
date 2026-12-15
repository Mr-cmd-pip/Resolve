import { expect, test } from '@playwright/test'
import { signInDemo } from './helpers'

// Phase 3E (demo mode: the demo has no stored response-clock history, and says so). The numbers are proven in supabase/tests/reports.test.ts.
const open = async (page: import('@playwright/test').Page) => { await page.getByRole('button', { name: 'Reports', exact: true }).click(); await expect(page.getByRole('heading', { name: 'Reports' })).toBeVisible() }

test.describe('reports', () => {
  test('52 an administrator opens reports and sees totals, charts with data tables, and the demo caveat', async ({ page }) => {
    await signInDemo(page, 'Alex Admin'); await open(page)
    await expect(page.getByText('Covers the organization')).toBeVisible()
    await expect(page.getByRole('note').filter({ hasText: 'Demo data' })).toBeVisible()
    for (const name of ['Volume', 'SLA compliance', 'Open backlog']) await expect(page.getByRole('region', { name })).toBeVisible()
    await page.getByText('Open backlog (data table)').click()
    await expect(page.getByRole('table', { name: 'open backlog' })).toBeVisible()
  })

  test('53 an agent is told the numbers cover only the tickets they can see', async ({ page }) => {
    await signInDemo(page, 'Ben Okoro'); await open(page)
    await expect(page.getByText('Covers the tickets you can see')).toBeVisible()
  })

  test('54 a bad range is refused before anything is requested; the export contains totals only, not ticket text', async ({ page }) => {
    await signInDemo(page, 'Alex Admin'); await open(page)
    await page.getByLabel('From', { exact: true }).fill('2026-12-14'); await page.getByLabel('To', { exact: true }).fill('2026-12-01')
    await expect(page.getByRole('alert')).toContainText('at most 366 days')
    await page.getByLabel('From', { exact: true }).fill('2026-12-01'); await page.getByLabel('To', { exact: true }).fill('2026-12-14')
    await expect(page.getByRole('alert')).toHaveCount(0)
    const dl = page.waitForEvent('download'); await page.getByRole('button', { name: 'Export CSV' }).click()
    const d = await dl; expect(d.suggestedFilename()).toBe('resolve-report-2026-12-01-to-2026-12-14.csv')
    const text = (await (await import('node:fs/promises')).readFile((await d.path())!, 'utf8'))
    expect(text.startsWith('section,label,a,b,c,d,e')).toBe(true); expect(text).not.toMatch(/VPN|printer|laptop/i)
  })

  test('55 requesters have no reports link', async ({ page }) => {
    await signInDemo(page, 'Emma Larsen'); await expect(page.getByRole('button', { name: 'Reports', exact: true })).toHaveCount(0)
  })
})
