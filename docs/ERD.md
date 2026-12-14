# Entity-relationship diagrams

> **Generated** by `npm run erd` from the migrations in `supabase/migrations/` (applied to PostgreSQL in PGlite, then read from the system catalogs). Do not edit by hand; re-run after a migration.

**37 tables · 56 foreign keys · 61 RLS policies · 29 triggers** (public schema). `profiles.id` also references Supabase's `auth.users`, which is outside this schema.

Notation: `}o--||` many-to-one, `}o--o|` many-to-one with the FK nullable, `|o--||` one-to-one. PK/FK marks key columns. Entities shown without columns are neighbours from another group.

## Overview
![All tables](erd/overview.png)
([SVG](erd/overview.svg), [Mermaid source](erd/overview.mmd))

## Identity and organisation
![Identity and organisation](erd/identity-and-organisation.png)

<details><summary>Mermaid source</summary>

```mermaid
erDiagram
    organizations {
        uuid id PK
        text name
        timestamptz created_at
    }
    profiles {
        uuid id PK
        text full_name
        text email
    }
    memberships {
        uuid org_id PK
        uuid user_id PK
        user_role role
        uuid department_id
    }
    departments {
        uuid id PK
        uuid org_id FK
        text name
    }
    assignment_groups {
        uuid id PK
        uuid org_id FK
        text name
    }
    group_members {
        uuid group_id PK
        uuid user_id PK
    }
    assignment_groups }o--|| organizations : "org_id"
    departments }o--|| organizations : "org_id"
    group_members }o--|| assignment_groups : "group_id"
    group_members }o--|| profiles : "user_id"
    memberships }o--|| organizations : "org_id"
    memberships }o--|| profiles : "user_id"
    profiles |o--|| auth.users : "id"
```
</details>

| Table | RLS policies | Triggers |
|---|---|---|
| `organizations` | 1 | 0 |
| `profiles` | 1 | 0 |
| `memberships` | 2 | 1 |
| `departments` | 2 | 0 |
| `assignment_groups` | 2 | 1 |
| `group_members` | 2 | 2 |

## Incident management
![Incident management](erd/incident-management.png)

<details><summary>Mermaid source</summary>

```mermaid
erDiagram
    incidents {
        uuid id PK
        uuid org_id FK
        text number
        uuid caller_id FK
        text short_description
        text description
        text category
        text subcategory
        int2 impact
        int2 urgency
        text priority
        text priority_override_reason
        uuid assignment_group_id FK
        uuid assigned_to FK
        incident_status status
        text hold_reason
        text resolution_code
        text resolution_notes
        timestamptz resolved_at
        timestamptz closed_at
        int4 version
        tsvector fts
        timestamptz created_at
        timestamptz updated_at
        text cancel_reason
    }
    incident_counters {
        uuid org_id PK
        int8 last_value
    }
    incident_status_history {
        int8 id PK
        uuid incident_id FK
        uuid org_id
        incident_status from_status
        incident_status to_status
        uuid actor_id
        text reason
        timestamptz at
    }
    incident_comments {
        uuid id PK
        uuid incident_id FK
        uuid org_id
        uuid author_id FK
        text body
        timestamptz created_at
    }
    incident_work_notes {
        uuid id PK
        uuid incident_id FK
        uuid org_id
        uuid author_id FK
        text body
        timestamptz created_at
    }
    incident_attachments {
        uuid id PK
        uuid incident_id FK
        uuid org_id
        text storage_path
        text file_name
        text mime_type
        int4 size_bytes
        uuid uploaded_by FK
        timestamptz created_at
    }
    satisfaction_surveys {
        uuid id PK
        uuid incident_id FK
        uuid org_id
        uuid user_id FK
        int2 rating
        text comment
        timestamptz created_at
    }
    priority_rules {
        uuid org_id PK
        int2 impact PK
        int2 urgency PK
        text priority
    }
    saved_views {
        uuid id PK
        uuid org_id FK
        uuid user_id FK
        text name
        jsonb filters
        timestamptz created_at
    }
    incident_attachments }o--|| incidents : "incident_id"
    incident_attachments }o--o| profiles : "uploaded_by"
    incident_comments }o--|| profiles : "author_id"
    incident_comments }o--|| incidents : "incident_id"
    incident_counters |o--|| organizations : "org_id"
    incident_status_history }o--|| incidents : "incident_id"
    incident_work_notes }o--|| profiles : "author_id"
    incident_work_notes }o--|| incidents : "incident_id"
    incidents }o--o| profiles : "assigned_to"
    incidents }o--o| assignment_groups : "assignment_group_id"
    incidents }o--|| profiles : "caller_id"
    incidents }o--|| organizations : "org_id"
    priority_rules }o--|| organizations : "org_id"
    satisfaction_surveys |o--o| incidents : "incident_id"
    satisfaction_surveys }o--o| profiles : "user_id"
    saved_views }o--|| organizations : "org_id"
    saved_views }o--|| profiles : "user_id"
```
</details>

| Table | RLS policies | Triggers |
|---|---|---|
| `incidents` | 3 | 9 |
| `incident_counters` | 0 | 0 |
| `incident_status_history` | 1 | 0 |
| `incident_comments` | 2 | 3 |
| `incident_work_notes` | 2 | 2 |
| `incident_attachments` | 2 | 0 |
| `satisfaction_surveys` | 2 | 0 |
| `priority_rules` | 2 | 1 |
| `saved_views` | 1 | 0 |

## SLA and calendars
![SLA and calendars](erd/sla-and-calendars.png)

<details><summary>Mermaid source</summary>

```mermaid
erDiagram
    business_calendars {
        uuid id PK
        uuid org_id FK
        text name
        jsonb hours
        text time_zone
    }
    calendar_holidays {
        uuid calendar_id PK
        date day PK
        text name
        jsonb hours
    }
    sla_definitions {
        uuid id PK
        uuid org_id FK
        text kind
        text priority
        int4 target_minutes
        uuid calendar_id FK
        text_array pause_statuses
        text_array stop_statuses
        numeric_array escalation_thresholds
    }
    ticket_slas {
        uuid id PK
        uuid org_id
        uuid incident_id FK
        uuid definition_id FK
        bool breached
        bool active
        text kind
        numeric elapsed_minutes
        timestamptz due_at
        bool running
        bool stopped
        timestamptz last_calc_at
        timestamptz created_at
    }
    sla_events {
        int8 id PK
        uuid ticket_sla_id FK
        uuid org_id
        text type
        timestamptz at
    }
    business_calendars }o--|| organizations : "org_id"
    calendar_holidays }o--|| business_calendars : "calendar_id"
    sla_definitions }o--o| business_calendars : "calendar_id"
    sla_definitions }o--|| organizations : "org_id"
    sla_events }o--|| ticket_slas : "ticket_sla_id"
    ticket_slas }o--|| sla_definitions : "definition_id"
    ticket_slas }o--|| incidents : "incident_id"
```
</details>

| Table | RLS policies | Triggers |
|---|---|---|
| `business_calendars` | 2 | 1 |
| `calendar_holidays` | 1 | 0 |
| `sla_definitions` | 2 | 1 |
| `ticket_slas` | 1 | 0 |
| `sla_events` | 1 | 0 |

## Automation, notifications and audit
![Automation, notifications and audit](erd/automation-notifications-and-audit.png)

<details><summary>Mermaid source</summary>

```mermaid
erDiagram
    workflow_rules {
        uuid id PK
        uuid org_id FK
        text name
        text trigger
        jsonb condition
        jsonb action
        bool active
    }
    workflow_execution_logs {
        int8 id PK
        uuid org_id
        uuid rule_id FK
        uuid ticket_id
        text event_id
        timestamptz at
    }
    notifications {
        uuid id PK
        uuid org_id
        uuid user_id FK
        text kind
        uuid ref_id
        text body
        timestamptz read_at
        timestamptz created_at
    }
    audit_logs {
        int8 id PK
        uuid org_id
        uuid actor_id
        text action
        text entity
        text entity_id
        jsonb detail
        timestamptz at
    }
    notifications }o--|| profiles : "user_id"
    workflow_execution_logs }o--o| workflow_rules : "rule_id"
    workflow_rules }o--|| organizations : "org_id"
```
</details>

| Table | RLS policies | Triggers |
|---|---|---|
| `workflow_rules` | 1 | 1 |
| `workflow_execution_logs` | 1 | 0 |
| `notifications` | 2 | 0 |
| `audit_logs` | 1 | 0 |

## Knowledge base
![Knowledge base](erd/knowledge-base.png)

<details><summary>Mermaid source</summary>

```mermaid
erDiagram
    knowledge_bases {
        uuid id PK
        uuid org_id FK
        text name
    }
    knowledge_articles {
        uuid id PK
        uuid org_id FK
        uuid kb_id FK
        text title
        text body_html
        text category
        text status
        int4 version
        uuid author_id FK
        uuid_array related_incident_ids
        int4 view_count
        tsvector fts
        timestamptz updated_at
    }
    knowledge_article_versions {
        int8 id PK
        uuid article_id FK
        uuid org_id
        int4 version
        text title
        text body_html
        uuid edited_by
        timestamptz at
    }
    knowledge_feedback {
        int8 id PK
        uuid article_id FK
        uuid org_id
        uuid user_id FK
        bool helpful
    }
    knowledge_article_versions }o--o| knowledge_articles : "article_id"
    knowledge_articles }o--o| profiles : "author_id"
    knowledge_articles }o--o| knowledge_bases : "kb_id"
    knowledge_articles }o--|| organizations : "org_id"
    knowledge_bases }o--|| organizations : "org_id"
    knowledge_feedback }o--o| knowledge_articles : "article_id"
    knowledge_feedback }o--o| profiles : "user_id"
```
</details>

| Table | RLS policies | Triggers |
|---|---|---|
| `knowledge_bases` | 2 | 0 |
| `knowledge_articles` | 4 | 2 |
| `knowledge_article_versions` | 1 | 0 |
| `knowledge_feedback` | 2 | 0 |

## Service catalog and requests (approvals and fulfilment: schema only)
![Service catalog and requests (approvals and fulfilment: schema only)](erd/service-catalog-and-requests.png)

<details><summary>Mermaid source</summary>

```mermaid
erDiagram
    service_catalog_items {
        uuid id PK
        uuid org_id FK
        text name
        text description
        bool requires_approval
        uuid fulfillment_group_id FK
        jsonb tasks
        bool active
        text category
    }
    catalog_item_fields {
        uuid id PK
        uuid item_id FK
        uuid org_id
        text label
        text kind
        bool required
        jsonb options
        int4 position
    }
    service_requests {
        uuid id PK
        uuid org_id FK
        text number
        uuid requester_id FK
        text status
        text rejection_reason
        timestamptz created_at
    }
    requested_items {
        uuid id PK
        uuid request_id FK
        uuid org_id
        uuid item_id FK
        jsonb answers
        text item_name
        jsonb details
    }
    request_counters {
        uuid org_id PK
        int8 last_value
    }
    fulfillment_tasks {
        uuid id PK
        uuid request_id FK
        uuid org_id
        text title
        uuid assignment_group_id FK
        text status
    }
    approvals {
        uuid id PK
        uuid request_id FK
        uuid org_id
        uuid approver_id FK
        text decision
        text reason
        timestamptz decided_at
    }
    approvals }o--|| profiles : "approver_id"
    approvals }o--|| service_requests : "request_id"
    catalog_item_fields }o--|| service_catalog_items : "item_id"
    fulfillment_tasks }o--o| assignment_groups : "assignment_group_id"
    fulfillment_tasks }o--|| service_requests : "request_id"
    request_counters |o--|| organizations : "org_id"
    requested_items }o--|| service_catalog_items : "item_id"
    requested_items }o--|| service_requests : "request_id"
    service_catalog_items }o--o| assignment_groups : "fulfillment_group_id"
    service_catalog_items }o--|| organizations : "org_id"
    service_requests }o--|| organizations : "org_id"
    service_requests }o--|| profiles : "requester_id"
```
</details>

| Table | RLS policies | Triggers |
|---|---|---|
| `service_catalog_items` | 2 | 2 |
| `catalog_item_fields` | 2 | 2 |
| `service_requests` | 1 | 1 |
| `requested_items` | 2 | 0 |
| `request_counters` | 0 | 0 |
| `fulfillment_tasks` | 2 | 0 |
| `approvals` | 2 | 0 |

## Assets (schema only, UI not built)
![Assets (schema only, UI not built)](erd/assets.png)

<details><summary>Mermaid source</summary>

```mermaid
erDiagram
    assets {
        uuid id PK
        uuid org_id FK
        text kind
        text name
        text serial
        text status
        date warranty_until
    }
    asset_assignments {
        uuid id PK
        uuid asset_id FK
        uuid org_id
        uuid user_id FK
        timestamptz from_at
        timestamptz to_at
    }
    asset_assignments }o--o| assets : "asset_id"
    asset_assignments }o--o| profiles : "user_id"
    assets }o--|| organizations : "org_id"
```
</details>

| Table | RLS policies | Triggers |
|---|---|---|
| `assets` | 2 | 0 |
| `asset_assignments` | 2 | 0 |

## What the diagrams do not show
**Tenant column without a foreign key.** 17 tables carry an `org_id` that is *not* a foreign key to `organizations` (`approvals`, `asset_assignments`, `audit_logs`, `catalog_item_fields`, `fulfillment_tasks`, `incident_attachments`, `incident_comments`, `incident_status_history`, `incident_work_notes`, `knowledge_article_versions`, `knowledge_feedback`, `notifications`, `requested_items`, `satisfaction_surveys`, `sla_events`, `ticket_slas`, `workflow_execution_logs`). On child rows (comments, notes, history, attachments, surveys, versions) it is a denormalised copy of the parent's organisation used by row-level security; on audit and notification rows it is the tenant key itself. Neither has referential integrity: consistency is enforced by policies and triggers, and tested (`supabase/tests/isolation.test.ts`, `hardening.test.ts`), not by a constraint. A composite foreign key `(org_id, parent_id)` would make the database enforce it structurally: a candidate improvement, not done.

Row-level security rules, trigger logic and function privileges (see [SECURITY.md](SECURITY.md) and [DATABASE.md](DATABASE.md)); `ticket_slas` is one row per SLA clock per ticket, driven by the `sla_events` log (see [SLA.md](SLA.md)).
