// The decision logic of the invite function, with no Deno or network code in it, so it can be tested here.
// index.ts wires the real Supabase clients into these dependencies.
export const ROLES = ['requester', 'agent', 'group_manager', 'admin', 'knowledge_manager'] as const
export const INVITES_PER_HOUR = 10
export const UNAVAILABLE = 'That person is not available' // the same words add_member uses, so nothing here says whether an email is a member elsewhere

export type Outcome = { code?: string } | null // null = success; code is the Postgres errcode from add_member
export type Deps = {
  /** Checks the caller's token with Supabase Auth. Returns the user id, or null. */
  verifyCaller(token: string): Promise<string | null>
  /** Calls add_member with the CALLER's session, so its own admin check and audit entry apply. */
  addMember(token: string, org: string, email: string, role: string): Promise<Outcome>
  /** Memberships this caller has added in the last hour (from the audit log). */
  recentAdds(callerId: string): Promise<number>
  /** True when any account with this email exists, in any organisation (profiles hold every account's email). Checked before inviting, because inviting an existing, unconfirmed account would email it again and hand it back. */
  accountExists(email: string): Promise<boolean>
  /** Sends the invitation. The redirect target is fixed in the function's settings, never taken from the request. */
  invite(email: string): Promise<{ userId: string; createdAt: string } | { error: { status?: number; message: string } }>
  /** Removes an account this call created, when the membership could not be added afterwards. */
  deleteUser(id: string): Promise<void>
}
export type In = { method: string; origin: string | null; authorization: string | null; body: unknown; allowedOrigins: string[] }
export type Out = { status: number; headers: Record<string, string>; body: { ok?: true; invited?: boolean; error?: string } | null }

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function handle(i: In, d: Deps): Promise<Out> {
  const startedAt = Date.now()
  const headers: Record<string, string> = { 'Content-Type': 'application/json', Vary: 'Origin' }
  if (i.origin && i.allowedOrigins.includes(i.origin)) { headers['Access-Control-Allow-Origin'] = i.origin; headers['Access-Control-Allow-Headers'] = 'authorization, apikey, content-type, x-client-info'; headers['Access-Control-Allow-Methods'] = 'POST, OPTIONS' }
  const out = (status: number, error?: string, extra?: { invited: boolean }): Out => ({ status, headers, body: error ? { error } : { ok: true, ...extra } })
  if (i.method === 'OPTIONS') return { status: 204, headers, body: null }
  if (i.method !== 'POST') return out(405, 'Use POST.')

  const token = /^Bearer (.+)$/.exec(i.authorization ?? '')?.[1]
  const caller = token ? await d.verifyCaller(token) : null
  if (!token || !caller) return out(401, 'Sign in again.')

  const b = (i.body ?? {}) as Record<string, unknown>
  const org = typeof b.org_id === 'string' ? b.org_id : '', role = typeof b.role === 'string' ? b.role : ''
  const email = typeof b.email === 'string' ? b.email.trim().toLowerCase() : ''
  if (!UUID.test(org) || !(ROLES as readonly string[]).includes(role)) return out(422, 'Choose a role.')
  if (email.length > 254 || !EMAIL.test(email)) return out(422, 'Enter a valid email address.')

  const fail = (o: NonNullable<Outcome>): Out => o.code === '42501' ? out(403, 'Only administrators can add people.') : o.code === '22023' || o.code === '22P02' ? out(422, 'Choose a role.') : o.code === 'P0002' ? out(422, UNAVAILABLE) : out(500, 'Could not add this person.')

  // 1. An account with no organisation is simply added: no email needed. This also runs add_member's administrator check before anything is sent.
  const first = await d.addMember(token, org, email, role)
  if (!first) return out(200, undefined, { invited: false })
  if (first.code !== 'P0002') return fail(first)

  // 2. Nobody with that email can be added. It may not exist (invite them) or belong to an organisation already (the invite is refused).
  if (await d.recentAdds(caller) >= INVITES_PER_HOUR) return out(429, 'Too many people added in the last hour. Try again later.')
  if (await d.accountExists(email)) return out(422, UNAVAILABLE) // a member elsewhere, or someone invited by another organisation who has not accepted yet
  const sent = await d.invite(email)
  if ('error' in sent) {
    const m = sent.error.message.toLowerCase()
    if (sent.error.status === 429 || m.includes('rate limit')) return out(429, 'The email service has reached its sending limit. Try again later.')
    if (m.includes('not authorized')) return out(422, 'This project\'s email service can only send to its own team. Set up a custom email provider (Supabase, Authentication, SMTP).')
    return out(422, UNAVAILABLE)
  }

  // 3. The new account joins the organisation. If that fails, the account this call created is removed again (the email has already gone).
  const second = await d.addMember(token, org, email, role)
  if (!second) return out(200, undefined, { invited: true })
  if (Date.parse(sent.createdAt) >= startedAt - 5000) await d.deleteUser(sent.userId).catch(() => undefined) // only an account this call created; never one that was already there
  return fail(second)
}
