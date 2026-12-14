/**
 * Creates the fictional demo auth users (fixed ids from supabase/tests/ids.ts) on YOUR dev project.
 * Run it yourself in a terminal; the service-role key never goes in the repo, the browser, or chat:
 *   SUPABASE_SERVICE_ROLE_KEY=... DEMO_PASSWORD='a-long-unique-passphrase' npx tsx scripts/seed-users.ts
 * Then run supabase/seed.sql in the SQL editor to create orgs, roles, groups and sample tickets.
 */
import { createClient } from '@supabase/supabase-js'
import { USERS } from '../supabase/tests/ids'

const url = process.env.VITE_SUPABASE_URL ?? process.env.SUPABASE_URL
const key = process.env.SUPABASE_SERVICE_ROLE_KEY
const password = process.env.DEMO_PASSWORD
const names: Record<string, string> = { emma: 'Emma Larsen', raj: 'Raj Patel', ana: 'Ana Ruiz', ben: 'Ben Okoro', gwen: 'Gwen Tan', alex: 'Alex Admin', kim: 'Kim Knowles', zed: 'Zed Zhang', yara: 'Yara Yilmaz', bob: 'Bob Boss' }

if (!url || !key || !password) { console.error('Set VITE_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY and DEMO_PASSWORD.'); process.exit(1) }
if (key.startsWith('sb_publishable_')) { console.error('That is the publishable key. Use the secret/service-role key.'); process.exit(1) }
if (password.length < 12) { console.error('DEMO_PASSWORD must be at least 12 characters.'); process.exit(1) }

const admin = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })
for (const [name, id] of Object.entries(USERS)) {
  const email = `${name}.demo@example.com`
  const { error } = await admin.auth.admin.createUser({ id, email, password, email_confirm: true, user_metadata: { full_name: names[name] } })
  console.log(error ? (/already/i.test(error.message) ? `exists   ${email}` : `FAILED   ${email}: ${error.message}`) : `created  ${email}`)
}
