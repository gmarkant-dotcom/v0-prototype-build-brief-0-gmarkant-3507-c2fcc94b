# Vendor status display: the latest update is the status

2026-12-22, branch `fix/vendor-status-display`. No migration, no database access, no email sent.

## What was wrong

A vendor posted On Track, 72 percent. It saved, but the vendor's card printed `projects.status` (On Hold),
and the agency dashboard counted every unresolved older delayed or blocked update.

## The rule, in one place

`lib/latest-status-update.ts`:

1. The latest update on an assignment is its status. Older updates are history and are never written to.
2. Only that latest update can need attention: unresolved, and not `on_track` or `complete`. The latest is
   found first and tested second.
3. A vendor update never changes `projects.status`.

`lib/server/read-status-updates.ts` reads every update, resolved ones included, in pages of 1000, and
returns an error rather than a partial list.

## Where it is used

| Place | Change |
|---|---|
| `/partner/projects` card | Latest status, percent, "Set by the agency" for an override, "No update yet", "Project on hold". Reloads after a submit |
| Shared Projects, `/partner/network` | Same labels, same component (`components/vendor-work-status.tsx`) |
| `/agency/dashboard` | At most one alert per assignment; "Project on hold" beside the stage |
| `/agency/project` (through `active-engagements`) | Same alert rule. Older updates no longer appear under Unresolved Alerts |
| `GET /api/projects` | Same alert rule for its count and preview |

## Found and not fixed

1. **Agency overrides probably never save.** No recorded policy lets an agency insert into
   `partner_status_updates` (079 gives INSERT to the vendor side only), and both override writers send
   `budget_status: "on_track"`, which the table's check in `scripts/028` does not allow. Read from files,
   not tested on the live database.
2. The override form in `app/agency/project/page.tsx` stamps `created_at` from the browser's clock. A wrong
   clock could make an override look older or newer than a vendor's update.
3. `/agency/project` lists one row per awarded scope but status is kept per assignment, so a vendor with
   two scopes on one project has its one alert counted twice in that page's totals. The dashboard counts it once.
4. The dashboard counts updates on assignments that are no longer awarded; `/agency/project` lists awarded
   ones only, so such an alert cannot be resolved there.
5. `lib/project-mapper.ts` shows cancelled projects as on hold.
6. The project edit screen turns `paused` into `on_hold`, and `cancelled` into `draft`, when it loads.
7. `PATCH /api/projects/[id]` accepts any status value.
8. `app/api/agency/utilization/route.ts` and `app/api/partner/dashboard/route.ts` read status updates without
   paging, so past 1000 rows they can miss some.
9. Pale green text remains on `/partner/projects`: the "Resolved" mark, the submit success message, and the
   On Time and On Budget review badges.
10. `scripts/check-org-id-reads.mjs --guard` fails on `app/api/marketplace/discoverable/route.ts`. It failed
    before this branch too.
