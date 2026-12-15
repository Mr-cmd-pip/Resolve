import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { Modal } from './Dialog'
import { Async, useAct } from './hooks'
import { useRepo, type PersonRow } from '../data/repo'
import { isStaff, plural, ROLE_LABEL, ROLES } from '../domain/people'
import type { Role } from '../domain/types'

/** Administrators: add people, change roles, remove, and manage groups. Group managers see the same list and can change group places. Everything is enforced by the database (migration 0012). */
export function People() {
  const repo = useRepo(), admin = repo.me.role === 'admin'
  const q = useQuery({ queryKey: ['team'], queryFn: () => repo.team() })
  const { err, run, busy, setErr } = useAct()
  const [adding, setAdding] = useState(false), [groupsFor, setGroupsFor] = useState<string | null>(null)
  const [removing, setRemoving] = useState<PersonRow | null>(null), [group, setGroup] = useState<{ id: string | null; name: string } | null>(null)
  const [draft, setDraft] = useState<Record<string, Role>>({}) // a role is only saved by its button: arrow keys on a closed list change the value at once
  const fresh = () => setErr('')
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2"><h1 className="text-xl font-semibold">People</h1>
        {admin && <><button className="btn-ghost ml-auto" onClick={() => { fresh(); setGroup({ id: null, name: '' }) }}>Add group</button><button className="btn" onClick={() => { fresh(); setAdding(true) }}>Add person</button></>}</div>
      {!admin && <p className="text-sm text-slate-600 dark:text-slate-400">Administrators add people and change roles. As a group manager you can change who is in a group.</p>}
      {err && !adding && !groupsFor && !removing && !group && <p role="alert" className="rounded-md bg-red-50 p-2 text-sm text-red-700 dark:bg-red-950 dark:text-red-300">{err}</p>}
      <Async q={q}>{(t) => {
        const gname = new Map(t.groups.map((g) => [g.id, g.name]))
        const person = t.people.find((p) => p.id === groupsFor)
        return (<>
          <div className="card overflow-x-auto"><table className="w-full text-left text-sm"><caption className="sr-only">People in your organization</caption>
            <thead><tr><th scope="col">Name</th><th scope="col">Role</th><th scope="col">Groups</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>{t.people.map((p) => {
              const me = p.id === repo.me.id
              return (<tr key={p.id} className="border-t border-slate-200 align-middle dark:border-slate-800">
                <th scope="row" className="px-3 py-2.5 text-sm font-medium">{p.name}{me && <span className="ml-1 text-xs font-normal text-slate-600 dark:text-slate-400">(you)</span>}<div className="text-xs font-normal text-slate-600 dark:text-slate-400">{p.email}</div></th>
                <td className="px-3 py-2">{admin && !me
                  ? <div className="flex flex-wrap items-center gap-1"><select aria-label={`Role for ${p.name}`} className="input w-auto" value={draft[p.id] ?? p.role} disabled={busy} onChange={(e) => setDraft({ ...draft, [p.id]: e.target.value as Role })}>{ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}</select>
                    {draft[p.id] && draft[p.id] !== p.role && <><button className="btn" disabled={busy} aria-label={`Save role for ${p.name}`} onClick={async () => { fresh(); await run(() => repo.setMemberRole(p.id, draft[p.id])); setDraft(({ [p.id]: _gone, ...rest }) => rest) }}>Save role</button>
                      <button className="btn-ghost" aria-label={`Discard role change for ${p.name}`} onClick={() => setDraft(({ [p.id]: _gone, ...rest }) => rest)}>Discard</button></>}</div>
                  : ROLE_LABEL[p.role]}</td>
                <td className="px-3 py-2">{p.groupIds.length ? p.groupIds.map((g) => gname.get(g) ?? '—').join(', ') : <span className="text-slate-600 dark:text-slate-400">{isStaff(p.role) ? 'None' : 'Not applicable'}</span>}</td>
                <td className="px-3 py-2"><div className="flex flex-wrap justify-end gap-1">
                  {isStaff(p.role) && <button className="btn-ghost" aria-label={`Groups for ${p.name}`} onClick={() => { fresh(); setGroupsFor(p.id) }}>Groups</button>}
                  {admin && !me && <button className="btn-ghost" aria-label={`Remove ${p.name}`} onClick={() => { fresh(); setRemoving(p) }}>Remove</button>}</div></td>
              </tr>)
            })}</tbody></table></div>

          <section className="card p-4" aria-label="Groups">
            <h2 className="mb-2 text-sm font-semibold">Groups</h2>
            {t.groups.length === 0 ? <p className="text-sm text-slate-600 dark:text-slate-400">No groups yet.{admin ? ' Create one so incidents can be routed to a team.' : ''}</p> :
              <ul className="divide-y divide-slate-100 text-sm dark:divide-slate-800">{t.groups.map((g) => (
                <li key={g.id} className="flex items-center gap-2 py-1.5"><span className="font-medium">{g.name}</span>
                  <span className="text-slate-600 dark:text-slate-400">{plural(t.people.filter((p) => p.groupIds.includes(g.id)).length, 'member')}</span>
                  {admin && <button className="btn-ghost ml-auto" aria-label={`Rename ${g.name}`} onClick={() => { fresh(); setGroup({ id: g.id, name: g.name }) }}>Rename</button>}</li>))}</ul>}
          </section>

          {person && <Modal title={`Groups for ${person.name}`} onClose={() => setGroupsFor(null)}>
            <fieldset className="space-y-1 text-sm"><legend className="sr-only">Groups</legend>
              {t.groups.length === 0 && <p className="text-slate-600 dark:text-slate-400">There are no groups yet.</p>}
              {t.groups.map((g) => <label key={g.id} className="flex items-center gap-2"><input type="checkbox" checked={person.groupIds.includes(g.id)} disabled={busy} onChange={(e) => void run(() => repo.setGroupMember(g.id, person.id, e.target.checked))} />{g.name}</label>)}</fieldset>
            {err && <p role="alert" className="mt-2 text-sm text-red-700 dark:text-red-300">{err}</p>}
            <div className="mt-3 flex justify-end"><button className="btn" onClick={() => setGroupsFor(null)}>Done</button></div></Modal>}
        </>)
      }}</Async>

      {adding && <Modal title="Add person" onClose={() => setAdding(false)}>
        <form className="space-y-3 text-sm" onSubmit={async (e) => { e.preventDefault(); const f = new FormData(e.currentTarget); if (await run(() => repo.addMember(String(f.get('email') ?? ''), String(f.get('role')) as Role, f.get('invite') === 'on'))) setAdding(false) }}>
          <p className="text-slate-600 dark:text-slate-400">{repo.mode === 'demo' ? <>Try <b>nina@acme.example</b>: an account that exists but has no role yet.</> : <>Enter their email and a role. If they have no account yet, tick the box to email them an invitation (check the address first: they will be invited with this role); they choose their own password from the link.</>}</p>
          <div><label className="label" htmlFor="p-e">Email</label><input id="p-e" name="email" type="email" className="input" required autoComplete="off" /></div>
          <div><label className="label" htmlFor="p-r">Role</label><select id="p-r" name="role" className="input" defaultValue="requester">{ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}</select></div>
          <label className="flex items-start gap-2"><input type="checkbox" name="invite" className="mt-1" /><span>Send an invitation if they have no account yet{repo.mode === 'demo' && <span className="text-slate-600 dark:text-slate-400"> (demo: nothing is sent)</span>}</span></label>
          {err && <p role="alert" className="text-red-700 dark:text-red-300">{err}</p>}
          <div className="flex justify-end gap-2"><button type="button" className="btn-ghost" onClick={() => setAdding(false)}>Cancel</button><button className="btn" disabled={busy}>Add person</button></div></form></Modal>}

      {removing && <Modal title={`Remove ${removing.name}?`} onClose={() => setRemoving(null)}>
        <div className="space-y-3 text-sm"><p>They lose access to Resolve straight away. Their tickets and history stay. You can add them again later.</p>
          {err && <p role="alert" className="text-red-700 dark:text-red-300">{err}</p>}
          <div className="flex justify-end gap-2"><button className="btn-ghost" onClick={() => setRemoving(null)}>Cancel</button><button className="btn" disabled={busy} onClick={async () => { if (await run(() => repo.removeMember(removing.id))) setRemoving(null) }}>Remove {removing.name}</button></div></div></Modal>}

      {group && <Modal title={group.id ? 'Rename group' : 'Add group'} onClose={() => setGroup(null)}>
        <form className="space-y-3 text-sm" onSubmit={async (e) => { e.preventDefault(); if (await run(() => repo.saveGroup(group.id, group.name))) setGroup(null) }}>
          <div><label className="label" htmlFor="g-n">Group name</label><input id="g-n" className="input" required maxLength={120} value={group.name} onChange={(e) => setGroup({ ...group, name: e.target.value })} /></div>
          {err && <p role="alert" className="text-red-700 dark:text-red-300">{err}</p>}
          <div className="flex justify-end gap-2"><button type="button" className="btn-ghost" onClick={() => setGroup(null)}>Cancel</button><button className="btn" disabled={busy}>{group.id ? 'Save' : 'Add group'}</button></div></form></Modal>}
    </div>
  )
}
