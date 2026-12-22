# 126: vendors no longer read the project row

Branch `fix/project-vendor-visibility`, from 6d6df22. Unattended run, 2026-12-22. Not pushed, not merged,
not applied. No live database was touched and no email was sent.

RLS below means row level security: the database rules that decide which rows a signed-in user can read.

## 1. In short

- The leak is as you described it. Any assignment, in any status, showed a vendor the whole project row.
- Migration 126 removes that rule. A vendor now gets eight safe fields, for awarded work only, through one
  database function.
- **A second hole would have undone the fix:** a vendor could mark its own invitation as awarded with a
  direct database call. 126 closes that too.
- **Two more leaks were in the code, not the database.** Both are fixed on this branch:
  - A Lightning invitation sent with "release budget" on and no figure entered sent the vendor the
    project's master budget.
  - The guest bid link sent the project description before any award.

## 2. Every vendor read of projects (Step 0)

Line numbers are from the base commit, 6d6df22. "Breaks" means: if 126 were applied with the old code.

| Where | Columns | Breaks? |
|---|---|---|
| `app/api/partner/projects/route.ts:193` | id, name, client_name, **budget_range**, start_date, end_date, status | Yes, names and dates go blank |
| `app/api/partner/dashboard/route.ts:284`, `:426` | id, name | Yes, generic names |
| `app/api/partner/network/[agencyId]/route.ts:270` | id, name, status, updated_at | Yes, shared projects empty |
| `app/api/partner/onboarding-packages/route.ts:62` | id, name, client_name | Yes, names blank |
| `app/api/partner/projects/[projectId]/active-engagement/route.ts:150` | id, name, org_id, end_date | Yes, 404 |
| `app/api/partner/payments/route.ts:180` (embedded select) | name, client_name | Yes, names blank |
| `app/api/projects/route.ts:355` (embedded select, vendor branch) | **every column** (the route returned only safe ones) | Yes, empty list |
| `app/api/projects/[id]/partner/route.ts:58` (embedded select) | includes **budget_range, description**, title | Already broken: `title` does not exist. Nothing calls it |
| `app/api/documents/[id]/route.ts:57` (embedded inner join) | org_id | Yes, vendor downloads return 404 |
| `app/api/documents/upload/route.ts:36` | id, org_id | Yes, vendor uploads return 404 |
| `lib/server/budget/vendor-documents.ts:93` | id, name | Yes, generic names. File is off limits, so its route supplies the name |
| `app/api/partner/projects/[projectId]/status-update/route.ts:239` | org_id, title | Already broken (`title`) |
| `app/api/partner/rfps/[id]/nda-notify/route.ts:77` | id, title | Already broken (`title`) |
| `app/api/projects/[id]/messages/route.ts:194` | title, org_id | Already broken (`title`) |
| `app/api/projects/[id]/agreements/[agreementId]/route.ts:63` | org_id, title | Already broken (`title`) |
| `app/api/projects/[id]/assignments/route.ts:301` (embedded select) | id, org_id, title, status | Already broken (`title`) |

**Browser queries:** no vendor page queries `projects` directly. The only browser read is the agency's, at
`app/agency/magic-rfp/page.tsx:316`.

**Server code using the service role (ignores RLS, so 126 cannot affect it):**

| Where | What reached the vendor |
|---|---|
| `app/api/rfp/guest/[token]/route.ts:374` | name, dates and **description**. Description now removed |
| `app/api/rfp/guest/[token]/route.ts:713`, `:862`, `lib/magic-token-attach.ts:286` | name only |
| `app/api/agency/rfp/magic-link/route.ts:297`, `:332`, `:352` | **budget_range**, as described in section 1. Now fixed |

**Other tables' rules that read `projects` while running as a vendor.** All of these ask "is the caller in
the organization that owns the project?", so they already return nothing for a vendor. None changes:

- 079: assignment_agreements, onboarding_deployments, onboarding_package_documents, onboarding_packages,
  partner_status_updates, payment_milestones, project_documents, project_messages
- 083: inserts into project_documents and project_messages
- 097, 098: project leads and roles
- 103, 104: budget tables, source_documents, ledger_entries
- 114, 118, 121: rfp_magic_tokens, rfp_records, delivery_reviews

One trigger is affected: `source_documents_guard` (104:605) looks the project up with the caller's rights.
No rule lets a vendor insert there and no code tries, so nothing in use changes.

## 3. The option chosen, and why

**Chosen: (b).** Remove vendor access to `projects` and serve safe fields through one function,
`vendor_awarded_projects()`.

**Why not (a), a separate agency-only table:**

- It does not close the leak alone. Invited and declined vendors would still read the project name, client
  name and dates, so the rule would have to change anyway.
- It needs a data copy, a later clean-out, and edits to every agency screen that reads or writes the budget.
  Some of those files were off limits.

**The function returns** id, org_id, name, client_name, status, start_date, end_date and updated_at. It
returns a project only when:

- the assignment is awarded, or completed with an award date; and
- the award came from the organization that owns the project.

It does not look at the relationship status, so a vendor keeps its view of awarded work after the
relationship ends, as you ruled.

**Why there is also a guard on assignments.** The existing rule (079:1585) lets a vendor update its own
assignment and fixes only the partnership. A vendor could set itself to awarded, or point the assignment at
another project. The guard lets a vendor accept or decline its own invitation and nothing else. It works
alongside the similar guard proposed in `docs/vendor-write-pass-2-design.md`.

**Code first.** `lib/server/vendor-projects.ts` calls the function. If the function does not exist yet, it
applies the same award rule in code, so vendors see the same thing before and after 126.

## 4. Local test results

| Check | Result |
|---|---|
| Pre-apply test | SAFE TO APPLY 126, 56 of 56 passed, everything rolled back |
| Broken versions of the migration (14) | All caught: 11 failed the right assertion, 3 stopped with the migration's own error |
| Unusual live states (9) | All answered correctly |
| Real files: dry run, apply, second run, down, re-apply | Passed. Down restores the exact starting state |
| Shared vendor read, before and after 126 | Same output for all six callers and filters tried |
| `lib/server/vendor-projects.test.ts` | 17 assertions passed |
| Migration body inside the pre-apply test | Byte-identical |
| `pnpm exec tsc --noEmit` | Passed |
| `pnpm build` | Passed |
| Lint on touched files | No new errors. One existing error in `app/partner/projects/page.tsx` (line 703 before, 702 now) |
| `identity-columns` guard | Passed |
| `org-id-reads` guard | **Fails** on `app/api/marketplace/discoverable/route.ts`, which this branch does not touch |

**One test expectation was corrected.** The BEFORE half of the full-table scan first required the marked data
to appear in `projects` and nowhere else. A harmless view that respects RLS broke that. It now requires
`projects` to be among the places. The AFTER half still requires "nowhere".

**What the local database cannot prove:**

- That the live schema matches the stub, which holds only the tables 126 touches. Whether 122 to 125 are live
  is unknown. The pre-flight and the pre-apply test check this when you run them.
- How the live web layer (PostgREST) reports a missing function. The code handles its documented code, PGRST202.
- The routes themselves. They were type-checked and built, not called over the web. The two code leak fixes
  have no automated test.

## 5. Apply order

1. Deploy the code. This alone closes the two code leaks.
2. Run `supabase/sql-checks/126-project-vendor-visibility-inventory.sql` and read R2, R3, R4 and R9.
3. Run `supabase/migrations/126_preapply_test.sql`. The first line must read `SAFE TO APPLY 126.`
4. Dry run: change COMMIT to ROLLBACK, run it, and confirm nothing changed.
5. Run `supabase/migrations/126_project_vendor_visibility.sql`.
6. Run V1 to V4 from its header, then update `LIGAMENT_CONTEXT.md`.

If 126 runs before the code, vendor project names and document downloads disappear until the code ships.
Nothing leaks in that state. The down file reopens the leak; its header says so.

**The direct database leak stays open until step 5.** Deploying the code does not close it.

| File | BEGIN | Body start marker | Body end marker | COMMIT |
|---|---|---|---|---|
| `126_project_vendor_visibility.sql` | 124 | 125 | 371 | **372** |
| `126_project_vendor_visibility_down.sql` | 25 | none | none | **64** |

## 6. What a vendor will no longer see

These change when the code is deployed, not when 126 is applied.

- **Projects it was only invited to, accepted or declined:** no name, client, dates or status. They leave
  "shared projects" on the lead agency's page and the vendor project list.
- **Payments, onboarding packages, budget documents and dashboard items on a project not awarded to it:** the
  project shows as "Project" or "a project", with no client name.
- **Guest bid link:** no project description. The scope description still shows.
- **Lightning invitation with "release budget" on and no figure:** no budget.
- **Master budget:** it was sent to the browser on the vendor projects page but never displayed, so nothing
  visible changes there.

Invitations are otherwise unchanged. They use their own copy of the scope, released budget and released
client name.

## 7. Owner decisions

1. **Project description.** Treated as agency-only, including on the guest link. Should an awarded vendor, or
   a guest, see it?
2. **Lightning pre-fill.** "Use Selected Project" still fills the budget box with the master budget and the
   scope box with the project description. The agency sees both before sending, and the budget goes out only if
   "release budget" is ticked. Should the budget box start empty instead?
3. **Master budgets already sent.** R9 lists invitations whose released budget equals the master budget. 126
   does not change those rows. Should any be cleared?
4. **Past awards.** Until 126, a vendor could write its own award. R3 lists awards with no awarded bid. Some
   are normal; check any you do not recognize.
5. **Completed with no award date.** Hidden from the vendor. R4 lists them. Setting the award date brings one back.
6. **Five live vendor routes ask for `projects.title`, which does not exist** (section 2). Two agency reads do
   too: `assignments/route.ts:124` and `pool/colleague-connections/route.ts:148`. Among the effects, agency
   emails for vendor status updates and messages are not sent. I left them alone because repairing them starts
   sending email. Do you want them fixed?
7. **Documents shared with "all partners"** can still be read by invited and declined vendors (079:1607). That is
   a separate rule and I did not change it. Should it require an award?
8. **`/api/projects/[id]/partner`** has no caller. Delete it?

Also changed: uploading to a project the caller has no link to now answers 403 instead of 404.

## 8. Commands refused in this run

- A loop over all branches looking for migrations 122 and later. Their state is therefore unknown.
- Two combined read commands. I read the same files with the file reader.
- A script that would have edited the routes. I made the edits one by one.
- A build command with an extra `echo` attached. I ran the plain build.

Two early searches also failed on shell syntax and were re-run with the search tool.

Lab scripts are in `/Users/gam/ligament-reports/away-2026-12-22/lab-budget-leak` (not committed).
