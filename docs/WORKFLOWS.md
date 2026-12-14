# Workflow automation

`src/domain/workflow.ts`. A rule = trigger + condition + action (`assign_group`, `set_status`).
- **No duplicates**: each (ticket, rule, event) runs once; the same rule+action never re-applies to the same ticket. In SQL this is the unique key on `workflow_execution_logs (rule_id, ticket_id, event_id)`.
- **No recursion**: events caused by an action chain at most 3 deep.
- Seed rules: category → group, then `new` + group → `assigned`.
- Not built yet: approval routing, escalation reminders, resolution notifications as executable rules.
