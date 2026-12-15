import { describe, expect, it } from 'vitest'
import { handle, INVITES_PER_HOUR, UNAVAILABLE, type Deps, type Outcome } from './handler'

const ORG = '11111111-1111-4111-8111-111111111111'
const ok = { origin: 'https://resolve-live.vercel.app', allowedOrigins: ['https://resolve-live.vercel.app'] }
const req = (body: unknown = { org_id: ORG, email: ' New@Acme.Example ', role: 'agent' }, authorization: string | null = 'Bearer tok') => ({ method: 'POST', authorization, body, ...ok })
/** Fake dependencies that record every call, so a test can prove what did NOT happen. */
function fake(o: { caller?: string | null; adds?: Outcome[]; recent?: number; exists?: boolean; invite?: Awaited<ReturnType<Deps['invite']>> } = {}) {
  const calls: string[] = []; const adds = [...(o.adds ?? [{ code: 'P0002' }, null])]
  const d: Deps = {
    verifyCaller: async () => { calls.push('verify'); return o.caller === undefined ? 'admin-1' : o.caller },
    addMember: async (_t, _o, email, role) => { calls.push(`add:${email}:${role}`); return adds.shift() ?? null },
    recentAdds: async () => o.recent ?? 0,
    accountExists: async () => { calls.push('exists'); return o.exists ?? false },
    invite: async (email) => { calls.push(`invite:${email}`); return o.invite ?? { userId: 'new-1', createdAt: new Date().toISOString() } },
    deleteUser: async (id) => { calls.push(`delete:${id}`) },
  }
  return { d, calls }
}

describe('invite-member', () => {
  it('invites a person who has no account, then adds them through the caller\'s own session', async () => {
    const { d, calls } = fake(); const r = await handle(req(), d)
    expect(r.status).toBe(200); expect(r.body).toEqual({ ok: true, invited: true })
    expect(calls).toEqual(['verify', 'add:new@acme.example:agent', 'exists', 'invite:new@acme.example', 'add:new@acme.example:agent'])
  })
  it('adds an existing account that has no organisation without sending any email', async () => {
    const { d, calls } = fake({ adds: [null] }); const r = await handle(req(), d)
    expect(r.body).toEqual({ ok: true, invited: false }); expect(calls.some((c) => c.startsWith('invite'))).toBe(false)
  })
  it('refuses a non-administrator before any invitation is sent', async () => {
    const { d, calls } = fake({ adds: [{ code: '42501' }] }); const r = await handle(req(), d)
    expect(r.status).toBe(403); expect(calls.some((c) => c.startsWith('invite'))).toBe(false)
  })
  it('refuses requests with no token, a bad token, a bad role or a bad email, and never reaches the database', async () => {
    for (const [r, status] of [[req(undefined, null), 401], [req(undefined, 'Basic x'), 401], [req({ org_id: ORG, email: 'a@b.co', role: 'owner' }), 422], [req({ org_id: ORG, email: 'nope', role: 'agent' }), 422], [req({ org_id: 'x', email: 'a@b.co', role: 'agent' }), 422], [req(null), 422]] as const) {
      const { d, calls } = fake(); expect((await handle(r, d)).status).toBe(status); expect(calls.filter((c) => c.startsWith('add') || c.startsWith('invite'))).toEqual([])
    }
    const { d, calls } = fake({ caller: null }); expect((await handle(req(), d)).status).toBe(401); expect(calls).toEqual(['verify'])
  })
  it('stops at the hourly limit without sending anything', async () => {
    const { d, calls } = fake({ recent: INVITES_PER_HOUR }); const r = await handle(req(), d)
    expect(r.status).toBe(429); expect(calls.some((c) => c.startsWith('invite'))).toBe(false)
  })
  it('answers the same way whatever the reason an invite fails, so it does not reveal who belongs to an organisation', async () => {
    for (const message of ['A user with this email address has already been registered', 'something else', 'Error sending invite email']) {
      const { d } = fake({ invite: { error: { status: 422, message } } }); const r = await handle(req(), d)
      expect([r.status, r.body]).toEqual([422, { error: UNAVAILABLE }])
    }
  })
  it('never emails an account that already exists, such as one another organisation invited and nobody has accepted yet', async () => {
    const { d, calls } = fake({ exists: true }); const r = await handle(req(), d)
    expect([r.status, r.body]).toEqual([422, { error: UNAVAILABLE }]); expect(calls.some((c) => c.startsWith('invite') || c.startsWith('delete'))).toBe(false)
  })
  it('never deletes an account it did not create, even if one slips past the check', async () => {
    const { d, calls } = fake({ adds: [{ code: 'P0002' }, { code: 'P0002' }], invite: { userId: 'other-orgs-pending', createdAt: '2020-01-01T00:00:00Z' } }); const r = await handle(req(), d)
    expect(r.status).toBe(422); expect(calls.some((c) => c.startsWith('delete'))).toBe(false)
  })
  it('says so plainly when the email service will not send', async () => {
    const a = await handle(req(), fake({ invite: { error: { status: 429, message: 'email rate limit exceeded' } } }).d)
    const b = await handle(req(), fake({ invite: { error: { status: 422, message: 'Email address not authorized' } } }).d)
    expect(a.status).toBe(429); expect(b.status).toBe(422); expect(b.body?.error).toContain('custom email provider')
  })
  it('removes the account it created when the membership cannot be added afterwards', async () => {
    const { d, calls } = fake({ adds: [{ code: 'P0002' }, { code: '42501' }] }); const r = await handle(req(), d)
    expect(r.status).toBe(403); expect(calls.at(-1)).toBe('delete:new-1')
  })
  it('answers preflight requests, and only allows the listed origins', async () => {
    const { d } = fake(); const a = await handle({ method: 'OPTIONS', authorization: null, body: null, ...ok }, d)
    expect([a.status, a.headers['Access-Control-Allow-Origin']]).toEqual([204, ok.origin])
    const b = await handle({ method: 'OPTIONS', authorization: null, body: null, origin: 'https://evil.example', allowedOrigins: ok.allowedOrigins }, d)
    expect(b.headers['Access-Control-Allow-Origin']).toBeUndefined()
  })
})
