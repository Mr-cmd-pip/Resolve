import { expect, test } from '@playwright/test'
import { INC, nav, openTicket, signInDemo, switchTo } from './helpers'

// Phase 3D (demo mode: bytes are kept in memory only). The database rules are proven in supabase/tests/attachments.test.ts; Storage's own
// size and Content-Type enforcement is checked live by scripts/live-smoke.ts.
const png = { name: 'screenshot.png', mimeType: 'image/png', buffer: Buffer.from('89504e470d0a1a0a', 'hex') }

test.describe('attachments', () => {
  test('49 a requester attaches a file; the agent sees it and downloads it', async ({ page }) => {
    await signInDemo(page, 'Emma Larsen'); await openTicket(page, INC(1))
    await page.getByLabel('Attach a file').setInputFiles(png)
    const files = page.getByRole('region', { name: 'Attachments' })
    await expect(files.getByRole('button', { name: 'Download screenshot.png' })).toBeVisible()
    await expect(files).toContainText('Emma Larsen')
    await switchTo(page, 'Ben Okoro'); await nav(page, 'Incidents').click(); await openTicket(page, INC(1))
    const dl = page.waitForEvent('download')
    await files.getByRole('button', { name: 'Download screenshot.png' }).click()
    expect((await dl).suggestedFilename()).toBe('screenshot.png')
  })

  test('50 types and credentials are refused before anything is stored; the page says what is allowed', async ({ page }) => {
    await signInDemo(page, 'Emma Larsen'); await openTicket(page, INC(1))
    const files = page.getByRole('region', { name: 'Attachments' })
    await expect(files).toContainText('not scanned')
    await page.getByLabel('Attach a file').setInputFiles({ name: 'page.html', mimeType: 'text/html', buffer: Buffer.from('<script>1</script>') })
    await expect(files.getByRole('alert')).toContainText('That file type is not allowed')
    await page.getByLabel('Attach a file').setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('api_key = abc123') })
    await expect(files.getByRole('alert')).toContainText('looks like it contains a password')
    await expect(files).toContainText('No files.')
  })

  test('51 another requester cannot see the files on a ticket', async ({ page }) => {
    await signInDemo(page, 'Emma Larsen'); await openTicket(page, INC(1))
    await page.getByLabel('Attach a file').setInputFiles(png)
    await expect(page.getByRole('button', { name: 'Download screenshot.png' })).toBeVisible()
    await switchTo(page, 'Raj Patel'); await expect(page.getByRole('button', { name: 'Download screenshot.png' })).toHaveCount(0)
  })
})
