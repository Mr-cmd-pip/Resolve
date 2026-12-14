// Generates docs/ERD.md (Mermaid), docs/erd/*.svg and *.png from the REAL schema: the migrations applied to PGlite, then read from the catalogs.
// Nothing here is hand-drawn. Re-run after a migration:  npm run erd
import fs from 'node:fs'
import { chromium } from '@playwright/test'
import { makeDb } from '../supabase/tests/harness'

const DOMAINS: Record<string, string[]> = {
  'Identity and organisation': ['organizations', 'profiles', 'memberships', 'departments', 'assignment_groups', 'group_members'],
  'Incident management': ['incidents', 'incident_counters', 'incident_status_history', 'incident_comments', 'incident_work_notes', 'incident_attachments', 'satisfaction_surveys', 'priority_rules', 'saved_views'],
  'SLA and calendars': ['business_calendars', 'calendar_holidays', 'sla_definitions', 'ticket_slas', 'sla_events'],
  'Automation, notifications and audit': ['workflow_rules', 'workflow_execution_logs', 'notifications', 'audit_logs'],
  'Knowledge base': ['knowledge_bases', 'knowledge_articles', 'knowledge_article_versions', 'knowledge_feedback'],
  'Service catalog and requests (approvals and fulfilment: schema only)': ['service_catalog_items', 'catalog_item_fields', 'service_requests', 'requested_items', 'request_counters', 'fulfillment_tasks', 'approvals'],
  'Assets (schema only, UI not built)': ['assets', 'asset_assignments'],
}

const db = await makeDb()
const q = async (sql: string) => (await db.query<any>(sql)).rows
const cols = await q(`select c.table_name t, c.column_name n, c.udt_name u, c.is_nullable = 'YES' nul from information_schema.columns c join pg_tables p on p.tablename = c.table_name and p.schemaname = 'public' where c.table_schema = 'public' order by c.table_name, c.ordinal_position`)
const pks = new Set((await q(`select conrelid::regclass::text t, a.attname n from pg_constraint k join pg_attribute a on a.attrelid = k.conrelid and a.attnum = any(k.conkey) where k.contype = 'p' and k.connamespace = 'public'::regnamespace`)).map((r) => `${r.t}.${r.n}`))
const fks = await q(`select k.conrelid::regclass::text child, k.confrelid::regclass::text parent, a.attname col, not a.attnotnull optional,
  exists (select 1 from pg_index i where i.indrelid = k.conrelid and i.indisunique and i.indnkeyatts = 1 and i.indkey[0] = a.attnum) uniq
  from pg_constraint k join pg_attribute a on a.attrelid = k.conrelid and a.attnum = k.conkey[1] where k.contype = 'f' and k.connamespace = 'public'::regnamespace and cardinality(k.conkey) = 1
  union all select k.conrelid::regclass::text, k.confrelid::regclass::text, a.attname, not a.attnotnull, false from pg_constraint k join pg_attribute a on a.attrelid = k.conrelid and a.attnum = k.conkey[1] where k.contype = 'f' and k.connamespace = 'public'::regnamespace and cardinality(k.conkey) > 1 order by 1, 3`)
const fkCols = new Set(fks.map((f: any) => `${f.child}.${f.col}`))
const stats = await q(`select c.relname t, (select count(*) from pg_policy p where p.polrelid = c.oid)::int policies, (select count(*) from pg_trigger g where g.tgrelid = c.oid and not g.tgisinternal)::int triggers from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'r'`)

const tables = [...new Set(cols.map((c: any) => c.t))] as string[]
const assigned = Object.values(DOMAINS).flat()
const missing = tables.filter((t) => !assigned.includes(t)); const extra = assigned.filter((t) => !tables.includes(t))
if (missing.length || extra.length) { console.error('Domain map out of date. Unmapped:', missing, 'Not in schema:', extra); process.exit(1) }

const ty = (u: string) => u.replace(/^_(.*)$/, '$1_array')
const rel = (f: any) => `    ${f.child} ${f.uniq ? '|o' : '}o'}--${f.optional ? 'o|' : '||'} ${f.parent} : "${f.col}"`
const entity = (t: string) => `    ${t} {\n${cols.filter((c: any) => c.t === t).map((c: any) => `        ${ty(c.u)} ${c.n}${pks.has(`${t}.${c.n}`) ? ' PK' : fkCols.has(`${t}.${c.n}`) ? ' FK' : ''}`).join('\n')}\n    }`
const diagram = (names: string[]) => {
  const rs = fks.filter((f: any) => names.includes(f.child) && (names.includes(f.parent) || true) && f.child !== f.parent)
  const self = fks.filter((f: any) => names.includes(f.child) && f.child === f.parent)
  return `erDiagram\n${names.map(entity).join('\n')}\n${[...rs, ...self].map(rel).join('\n')}\n`
}
const overview = `erDiagram\n${fks.filter((f: any) => f.child !== f.parent).map((f: any) => `    ${f.child} ${f.uniq ? '|o' : '}o'}--${f.optional ? 'o|' : '||'} ${f.parent} : ""`).join('\n')}\n`

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
const diagrams: { file: string; title: string; src: string }[] = [{ file: 'overview', title: 'All tables and foreign keys', src: overview }, ...Object.entries(DOMAINS).map(([title, names]) => ({ file: slug(title.split(' (')[0]), title, src: diagram(names) }))]

fs.mkdirSync('docs/erd', { recursive: true })
const browser = await chromium.launch(); const page = await browser.newPage({ deviceScaleFactor: 2 })
await page.setContent('<body style="margin:0;background:#fff"><div id="out"></div></body>')
await page.addScriptTag({ path: 'node_modules/mermaid/dist/mermaid.min.js' })
await page.evaluate(() => (window as any).mermaid.initialize({ startOnLoad: false, theme: 'neutral', er: { useMaxWidth: false }, securityLevel: 'strict' }))
for (const d of diagrams) {
  fs.writeFileSync(`docs/erd/${d.file}.mmd`, d.src)
  const svg = await page.evaluate(async (src) => { const r = await (window as any).mermaid.render('g' + Math.random().toString(36).slice(2), src); document.getElementById('out')!.innerHTML = r.svg; return r.svg as string }, d.src)
  fs.writeFileSync(`docs/erd/${d.file}.svg`, svg)
  await page.locator('#out svg').screenshot({ path: `docs/erd/${d.file}.png` })
}
await browser.close()

const st = new Map(stats.map((s: any) => [s.t, s]))
const total = { policies: stats.reduce((a: number, s: any) => a + s.policies, 0), triggers: stats.reduce((a: number, s: any) => a + s.triggers, 0) }
let md = `# Entity-relationship diagrams

> **Generated** by \`npm run erd\` from the migrations in \`supabase/migrations/\` (applied to PostgreSQL in PGlite, then read from the system catalogs). Do not edit by hand; re-run after a migration.

**${tables.length} tables · ${fks.length} foreign keys · ${total.policies} RLS policies · ${total.triggers} triggers** (public schema). \`profiles.id\` also references Supabase's \`auth.users\`, which is outside this schema.

Notation: \`}o--||\` many-to-one, \`}o--o|\` many-to-one with the FK nullable, \`|o--||\` one-to-one. PK/FK marks key columns. Entities shown without columns are neighbours from another group.

## Overview
![All tables](erd/overview.png)
([SVG](erd/overview.svg), [Mermaid source](erd/overview.mmd))

`
for (const [title, names] of Object.entries(DOMAINS)) {
  const f = slug(title.split(' (')[0])
  md += `## ${title}\n![${title}](erd/${f}.png)\n\n<details><summary>Mermaid source</summary>\n\n\`\`\`mermaid\n${diagrams.find((d) => d.file === f)!.src}\`\`\`\n</details>\n\n| Table | RLS policies | Triggers |\n|---|---|---|\n${names.map((n) => `| \`${n}\` | ${(st.get(n) as any).policies} | ${(st.get(n) as any).triggers} |`).join('\n')}\n\n`
}
// Child tables carry a denormalised org_id with no FK to organizations: list them from the catalog so the note stays true.
const orgNoFk = tables.filter((t) => cols.some((c: any) => c.t === t && c.n === 'org_id') && !fkCols.has(`${t}.org_id`))
md += `## What the diagrams do not show
**Tenant column without a foreign key.** ${orgNoFk.length} tables carry an \`org_id\` that is *not* a foreign key to \`organizations\` (${orgNoFk.map((t) => `\`${t}\``).join(', ')}). On child rows (comments, notes, history, attachments, surveys, versions) it is a denormalised copy of the parent's organisation used by row-level security; on audit and notification rows it is the tenant key itself. Neither has referential integrity: consistency is enforced by policies and triggers, and tested (\`supabase/tests/isolation.test.ts\`, \`hardening.test.ts\`), not by a constraint. A composite foreign key \`(org_id, parent_id)\` would make the database enforce it structurally: a candidate improvement, not done.

Row-level security rules, trigger logic and function privileges (see [SECURITY.md](SECURITY.md) and [DATABASE.md](DATABASE.md)); \`ticket_slas\` is one row per SLA clock per ticket, driven by the \`sla_events\` log (see [SLA.md](SLA.md)).
`
fs.writeFileSync('docs/ERD.md', md)
console.log(`${tables.length} tables, ${fks.length} FKs, ${total.policies} policies, ${total.triggers} triggers; ${diagrams.length} diagrams`)
