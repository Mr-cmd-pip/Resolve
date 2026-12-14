import { expect, type Page } from '@playwright/test'

/** Fictional Acme demo personas (src/data/store.ts). Every test starts from the identical seed. */
export type Persona = 'Emma Larsen' | 'Raj Patel' | 'Ana Ruiz' | 'Ben Okoro' | 'Cleo Marsh' | 'Gwen Tan' | 'Alex Admin' | 'Kim Knowles'

export async function openDemo(page: Page) {
  await page.goto('/')
  await page.getByRole('button', { name: 'Open the demo' }).click()
  await expect(page.getByRole('heading', { name: 'Resolve' })).toBeVisible()
}
export async function pickPersona(page: Page, who: Persona) {
  await page.getByRole('button', { name: new RegExp(who) }).click()
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible() // the name label is hidden on phones
}
export async function signInDemo(page: Page, who: Persona) { await openDemo(page); await pickPersona(page, who) }
export async function switchTo(page: Page, who: Persona) { await page.getByRole('button', { name: 'Sign out' }).click(); await pickPersona(page, who) }
export const nav = (page: Page, label: string) => page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: label, exact: true })
export const openTicket = (page: Page, number: string) => page.getByRole('button', { name: number, exact: true }).click()
/** Seeded tickets: INC0000001 VPN (Emma, in progress, Network, Ben) · 2 Finance drive (Raj, assigned) · 3 Outlook (Emma, on hold) · 4 Phishing (Raj, P1) · 5 Battery (Emma, new, no group) · 6 Printer (Raj, resolved) · 7 Wi-Fi (Emma, new) · 8 MFA (Raj, closed) */
export const INC = (n: number) => `INC${String(n).padStart(7, '0')}`
export const rows = (page: Page) => page.locator('tbody tr').filter({ has: page.locator('td button') })
