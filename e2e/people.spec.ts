import { expect, test, type Page } from '@playwright/test'
import { signInDemo } from './helpers'

// Phase 4 (demo mode). The database rules are proven in supabase/tests/people.test.ts.
const people = async (page: Page) => { await page.getByRole('button', { name: 'People', exact: true }).click(); await expect(page.getByRole('heading', { name: 'People', exact: true })).toBeVisible() }
const row = (page: Page, name: string) => page.getByRole('row').filter({ has: page.getByRole('rowheader', { name }) })

test.describe('people', () => {
  test('60 an administrator adds a person with a role, an unknown email is refused the same way, and your own role cannot be changed', async ({ page }) => {
    await signInDemo(page, 'Alex Admin'); await people(page)
    await expect(page.getByRole('combobox', { name: 'Role for Alex Admin' })).toHaveCount(0) // your own row is read only
    await page.getByRole('button', { name: 'Add person' }).click()
    let d = page.getByRole('dialog'); await d.getByLabel('Email').fill('nobody@acme.example'); await d.getByRole('button', { name: 'Add person' }).click()
    await expect(d.getByRole('alert')).toHaveText('That person is not available')
    await d.getByLabel('Email').fill('nina@acme.example'); await d.getByLabel('Role').selectOption('agent'); await d.getByRole('button', { name: 'Add person' }).click()
    await expect(row(page, 'Nina Ortiz')).toContainText('Agent')
    await page.getByRole('combobox', { name: 'Role for Nina Ortiz' }).selectOption('group_manager')
    await page.getByRole('button', { name: 'Discard role change for Nina Ortiz' }).click()
    await expect(page.getByRole('combobox', { name: 'Role for Nina Ortiz' })).toHaveValue('agent')
    await page.getByRole('combobox', { name: 'Role for Nina Ortiz' }).selectOption('group_manager')
    await page.getByRole('button', { name: 'Save role for Nina Ortiz' }).click()
    await expect(page.getByRole('button', { name: 'Save role for Nina Ortiz' })).toHaveCount(0)
    await expect(row(page, 'Nina Ortiz').getByRole('combobox')).toHaveValue('group_manager')
    await page.getByRole('button', { name: 'Add person' }).click(); d = page.getByRole('dialog')
    await d.getByLabel('Email').fill('nina@acme.example'); await d.getByRole('button', { name: 'Add person' }).click()
    await expect(d.getByRole('alert')).toHaveText('That person is not available') // already a member: same words, so it reveals nothing
  })

  test('61 someone who still holds open work cannot be demoted or removed; once clear they can, and can be added again', async ({ page }) => {
    await signInDemo(page, 'Alex Admin'); await people(page)
    await page.getByRole('combobox', { name: 'Role for Ben Okoro' }).selectOption('requester') // Ben has the open VPN incident
    await page.getByRole('button', { name: 'Save role for Ben Okoro' }).click()
    await expect(page.getByRole('alert')).toContainText('1 open incident'); await expect(page.getByRole('alert')).toContainText('Reassign or return')
    // after a refusal the list snaps back to his real role
    await expect(row(page, 'Ben Okoro').getByRole('combobox')).toHaveValue('agent')
    await page.getByRole('button', { name: 'Groups for Ben Okoro' }).click() // and he cannot be taken out of the group where the ticket sits
    await page.getByRole('dialog').getByLabel('Network Support').click() // refused, so it stays checked
    await expect(page.getByRole('dialog').getByRole('alert')).toContainText('open incident assigned in this group')
    await expect(page.getByRole('dialog').getByLabel('Network Support')).toBeChecked()
    await page.getByRole('dialog').getByRole('button', { name: 'Done' }).click()
    await page.getByRole('button', { name: 'Remove Ben Okoro' }).click(); await page.getByRole('dialog').getByRole('button', { name: 'Remove Ben Okoro' }).click()
    await expect(page.getByRole('dialog').getByRole('alert')).toContainText('1 open incident'); await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click()
    // Kim holds nothing: removing works, then adding the same account back works
    await page.getByRole('button', { name: 'Remove Kim Knowles' }).click(); await page.getByRole('dialog').getByRole('button', { name: 'Remove Kim Knowles' }).click()
    await expect(row(page, 'Kim Knowles')).toHaveCount(0)
    await page.getByRole('button', { name: 'Sign out' }).click() // a removed person is no longer offered at sign-in
    await expect(page.getByRole('button', { name: /Emma Larsen/ })).toBeVisible(); await expect(page.getByRole('button', { name: /Kim Knowles/ })).toHaveCount(0)
    await page.getByRole('button', { name: /Alex Admin/ }).click(); await people(page)
    await page.getByRole('button', { name: 'Add person' }).click()
    await page.getByRole('dialog').getByLabel('Email').fill('kim@acme.example'); await page.getByRole('dialog').getByRole('button', { name: 'Add person' }).click()
    await expect(row(page, 'Kim Knowles')).toBeVisible()
  })

  test('64 invite by email (demo sends nothing): a new address becomes a person only with the box ticked, a bad address and a member are refused', async ({ page }) => {
    await signInDemo(page, 'Alex Admin'); await people(page)
    await page.getByRole('button', { name: 'Add person' }).click()
    const d = page.getByRole('dialog'); await d.getByLabel('Email').fill('ola.new@acme.example'); await d.getByRole('button', { name: 'Add person' }).click()
    await expect(d.getByRole('alert')).toHaveText('That person is not available') // box not ticked: only existing accounts can be added
    await d.getByLabel('Send an invitation').check(); await d.getByLabel('Role').selectOption('agent'); await d.getByRole('button', { name: 'Add person' }).click()
    await expect(row(page, 'ola.new')).toContainText('Agent')
    await page.getByRole('button', { name: 'Add person' }).click()
    const d2 = page.getByRole('dialog'); await d2.getByLabel('Send an invitation').check(); await d2.getByLabel('Email').fill('ola.new@acme.example'); await d2.getByRole('button', { name: 'Add person' }).click()
    await expect(d2.getByRole('alert')).toHaveText('That person is not available') // already a member, even when inviting
  })

  test('62 groups: create, rename, put staff in them; a requester has no groups, and a credential in a name is refused', async ({ page }) => {
    await signInDemo(page, 'Alex Admin'); await people(page)
    await page.getByRole('button', { name: 'Add group' }).click(); const d = page.getByRole('dialog')
    await d.getByLabel('Group name').fill('password: hunter2'); await d.getByRole('button', { name: 'Add group' }).click(); await expect(d.getByRole('alert')).toContainText('Do not include passwords')
    await d.getByLabel('Group name').fill('Field Support'); await d.getByRole('button', { name: 'Add group' }).click()
    await expect(page.getByRole('region', { name: 'Groups' })).toContainText('Field Support')
    await page.getByRole('button', { name: 'Rename Field Support' }).click(); await page.getByRole('dialog').getByLabel('Group name').fill('Field Services'); await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click()
    await expect(page.getByRole('region', { name: 'Groups' })).toContainText('Field Services')
    await page.getByRole('button', { name: 'Groups for Ana Ruiz' }).click()
    await page.getByRole('dialog').getByLabel('Field Services').check(); await page.getByRole('dialog').getByRole('button', { name: 'Done' }).click()
    await expect(row(page, 'Ana Ruiz')).toContainText('Field Services')
    await expect(page.getByRole('button', { name: 'Groups for Emma Larsen' })).toHaveCount(0) // a requester cannot join a group
    await expect(row(page, 'Emma Larsen')).toContainText('Not applicable')
  })

  test('63 a group manager can look and change group places but not add, change roles or remove; others do not see People at all', async ({ page }) => {
    await signInDemo(page, 'Gwen Tan'); await people(page)
    await expect(page.getByRole('button', { name: 'Add person' })).toHaveCount(0)
    await expect(page.getByRole('combobox')).toHaveCount(0)
    await expect(page.getByRole('button', { name: /^Remove / })).toHaveCount(0)
    await page.getByRole('button', { name: 'Groups for Ana Ruiz' }).click(); await expect(page.getByRole('dialog')).toBeVisible()
    await page.getByRole('dialog').getByRole('button', { name: 'Done' }).click()
    await page.getByRole('button', { name: 'Sign out' }).click()
    await page.getByRole('button', { name: /Ben Okoro/ }).click(); await expect(page.getByRole('heading', { name: 'Service desk' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'People', exact: true })).toHaveCount(0) // an agent does not see it
  })
})
