// Supabase Edge Function: invite a person by email and give them a role. Deploy with:
//   supabase functions deploy invite-member --no-verify-jwt --project-ref <ref>
// --no-verify-jwt because projects on the new publishable/secret keys cannot use the platform's JWT check; this function verifies the caller itself.
// Settings (supabase secrets set ...): INVITE_REDIRECT_URL (where the invite link lands; must be in Authentication > URL Configuration > Redirect URLs)
// and optionally ALLOWED_ORIGINS (comma separated; default is the live site and the local dev server).
import { createClient } from 'npm:@supabase/supabase-js@2'
import { handle, type Deps } from './handler.ts'

const url = Deno.env.get('SUPABASE_URL')!
const key = (name: string, legacy: string) => { const j = Deno.env.get(name); if (j) { try { const o = JSON.parse(j) as Record<string, string>; const v = o['default'] ?? Object.values(o)[0]; if (v) return v } catch { /* fall through to the legacy variable */ } } return Deno.env.get(legacy)! }
const publishable = key('SUPABASE_PUBLISHABLE_KEYS', 'SUPABASE_ANON_KEY')
const secret = key('SUPABASE_SECRET_KEYS', 'SUPABASE_SERVICE_ROLE_KEY') // never leaves this function
const redirectTo = Deno.env.get('INVITE_REDIRECT_URL')
const allowedOrigins = (Deno.env.get('ALLOWED_ORIGINS') ?? 'https://resolve-live.vercel.app,http://localhost:5173').split(',').map((s) => s.trim())
const admin = createClient(url, secret, { auth: { persistSession: false } })
const asCaller = (token: string) => createClient(url, publishable, { global: { headers: { Authorization: `Bearer ${token}` } }, auth: { persistSession: false } })

const deps: Deps = {
  async verifyCaller(token) { const { data, error } = await asCaller(token).auth.getUser(token); return error ? null : data.user?.id ?? null },
  async addMember(token, org, email, role) { const { error } = await asCaller(token).rpc('add_member', { p_org: org, p_email: email, p_role: role }); return error ? { code: error.code } : null },
  async recentAdds(callerId) {
    const since = new Date(Date.now() - 3600_000).toISOString()
    const { count } = await admin.from('audit_logs').select('id', { count: 'exact', head: true }).eq('actor_id', callerId).eq('action', 'memberships.insert').gte('at', since)
    return count ?? 0
  },
  async accountExists(email) { const like = email.replace(/[\\%_]/g, (c) => '\\' + c); const { data, error } = await admin.from('profiles').select('id').ilike('email', like).limit(1); return error ? true : (data ?? []).length > 0 }, // on any doubt, treat it as existing: nothing is sent
  async invite(email) { const { data, error } = await admin.auth.admin.inviteUserByEmail(email, { redirectTo }); return error || !data.user ? { error: { status: error?.status, message: error?.message ?? 'failed' } } : { userId: data.user.id, createdAt: data.user.created_at } },
  async deleteUser(id) { await admin.auth.admin.deleteUser(id) },
}

const cors = (origin: string | null): Record<string, string> => origin && allowedOrigins.includes(origin) ? { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info', 'Access-Control-Allow-Methods': 'POST, OPTIONS', Vary: 'Origin' } : {}
Deno.serve(async (req) => {
  const origin = req.headers.get('origin'), json = { 'Content-Type': 'application/json', ...cors(origin) }
  try {
    if (!redirectTo && req.method !== 'OPTIONS') return new Response(JSON.stringify({ error: 'Invitations are not set up yet.' }), { status: 500, headers: json })
    const r = await handle({ method: req.method, origin, authorization: req.headers.get('authorization'), body: req.method === 'POST' ? await req.json().catch(() => null) : null, allowedOrigins }, deps)
    return new Response(r.body ? JSON.stringify(r.body) : null, { status: r.status, headers: r.headers })
  } catch (e) {
    console.error('invite-member failed', e instanceof Error ? e.message : e) // the message only: never log tokens or emails
    return new Response(JSON.stringify({ error: 'Could not send the invitation. Try again.' }), { status: 500, headers: json })
  }
})
