# Budget follow-ups report

2026-12-22, branch `fix/budget-followups`, from `main` at `22bbcd9`. Unattended run. Nothing was pushed or merged, no live database was touched, no email was sent.

**PARTLY DONE.** A, C and D are built and committed. B is proven safe but the file is not deleted, because the delete command needed an approval nobody was there to give. The unit test files were not run for the same reason.

## Commits

| Commit | What |
|---|---|
| `a93d48f` | A. The Lightning budget box starts empty and is never filled from the project |
| `61a67d2` | C. Eight routes read `projects.name`; assignment notes go to `notes` |
| `537375d` | D. Migration 127, its down file and its pre-apply test; not applied |
| the commit after it | This report |

## A. The Lightning RFP budget box

- The box starts empty. Selecting a project, or clicking "Use Selected Project", no longer puts a figure in it. The page no longer reads the project's budget at all.
- A figure you typed stays when you click "Use Selected Project". It is cleared when you switch to another project.
- The label now says "(optional)", and an empty box no longer stops you continuing.
- With "release budget" ticked and the box empty, the form says: **"No budget will be shared. You have not entered a figure. To share one, enter it under Budget range."**
- The server already released only a figure entered on the form, so it was not changed. The agency's own private record of the request still falls back to the project's budget. Vendors do not see that record.

**RFP Broadcast wizard: not changed.** It does not fill anything from the project's budget. Its line estimates come from the AI reading the brief, or from a saved draft, and nobody has to type them. Each line has its own release checkbox, which appears only when the line has an estimate. A figure the AI read from the brief can therefore reach a vendor if that box is ticked without checking the number. It is not the project's stored budget, so it is outside this change.

## B. The unused partner route: not deleted

The proof that nothing calls `app/api/projects/[id]/partner`:

- A search of every tracked file (app, components, contexts, hooks, lib, scripts, middleware, tests) finds the path only in the route itself, in documents, and at `scripts/check-org-id-reads.mjs:262`, a list of known exceptions that never calls it.
- Every caller of `/api/projects` was listed. None ends in `/partner`.
- It cannot work today in any case: it reads `bid_notes`, a column that does not exist.

`git rm` was refused, so the file is still there. To finish, run this, delete line 262 of `scripts/check-org-id-reads.mjs`, and commit:

```bash
git rm "app/api/projects/[id]/partner/route.ts"
```

## C. Reads of the missing `title` column

Ten reads in eight routes. Line numbers are from before the change.

| Route and line | What failed | What works now |
|---|---|---|
| `agency/pool/colleague-connections` :148 | Always empty, so the colleague filter on the vendor pool never appeared | The filter appears |
| `agency/projects/[projectId]/status-updates` GET :43 | Always 404 (no screen calls it) | Returns the updates |
| same, PATCH :145 | "Resolve" on a status update always failed, silently | It resolves, records the milestone, emails the vendor |
| `partner/projects/[projectId]/status-update` POST :240 | The update saved, but the agency was never emailed | The agency is emailed, for awarded work |
| `partner/rfps/[id]/nda-notify` :78 | The email went out saying "on Project" | Same email with the real project name |
| `projects/[id]/agreements/[agreementId]` PATCH :64 | Agency always 403; vendor saved with no email (no screen calls it) | Both work |
| `projects/[id]/assignments` POST :125 | Always 404 (no screen calls it) | Creates the assignment, saves `notes`, notifies |
| same, PATCH :301 | Always 404 (no screen calls it) | Award, accept and decline work and notify |
| `projects/[id]/messages` POST :195 | The email said "New message on Project" (no screen calls it) | Real project name |
| `projects/[id]/onboarding/deploy` POST :68 | Always 404 (its only screen component is not used anywhere) | Works |

`bid_notes` is replaced by `notes` in the assignments route. Every vendor path uses `readVendorProjects` or the vendor's own copy of the request; none reads `projects` directly.

### Emails that will start

From screens in use today:

| To | Subject |
|---|---|
| Vendor | `Your status update on {project} has been reviewed` |
| Lead agency | `{vendor} submitted a status update on {project}` |

Only if something calls a route that no screen calls today:

| To | Subject |
|---|---|
| Vendor | `New RFP from {agency}: {project}` |
| Lead agency | `{vendor} accepted the RFP for {project}`, or `declined the RFP for {project}` |
| Vendor | `You've been awarded {project}` |
| Vendor | `Your onboarding package is ready - {project}` |
| The other side of the agreement | `{party} viewed the agreement for {project}`, or `signed`, or `declined` |

In the accept and decline emails the project reads "your project" before an award, because a vendor may not read the name then.

Already sent today, wording only: to the lead agency `{vendor} has signed the NDA for {scope}`, and to the vendor `New message on {project}`.

## D. Migration 127: documents shared with all vendors need an award

**Authored, not applied.** Files: `supabase/migrations/127_shared_documents_need_award.sql`, its `_down.sql`, and `127_preapply_test.sql`.

One rule is rewritten in place. A document with visibility `all_partners` is now read only when `vendor_awarded_projects()` from migration 126 returns the project, so there is a single definition of "awarded". The half for documents shared with one assignment is 122's text, unchanged, including the condition 122 adds.

**Corrected 2026-12-22 on `release/dec22`.** The first version required a trigger, `project_assignments_vendor_award_guard`, that the corrected 126 no longer creates, so 127 could never run. It now requires 122's `project_assignments_write_guard` with the same test 126 uses. The rule it writes is unchanged.

**Order: 122, then 126, then 127.** 126 refuses without 122, and 127 refuses unless both are in. 123 may go in before or after 126; 125 goes last.

| Item | Value |
|---|---|
| Policy count | Unchanged by 127: 160 before and after once 122, 123 and 126 are in (157 without 123) |
| Migration lines | BEGIN 116, BODY START 117, BODY END 265, COMMIT 266 |
| Down file lines | BEGIN 23, COMMIT 67 |
| Test file | BODY START 46, BODY END 194; body byte-identical |

After the correction, on a local copy of the live structure with fictional rows, both release orders ran end to end, each test before its migration: 122, 123, 126, 127, 125 and 122, 126, 123, 127, 125. Every test passed (122: 123, 123: 81, 126: 65, 127: 41, 125: 58), and the down files in reverse restored the structure exactly.

Results of the first version, on a small stub database:

- The pre-apply test says `SAFE TO APPLY 127.  All 41 assertions passed.` and rolls back.
- Awarded, completed after an award, and awarded with the relationship ended: still read the document. Invited, accepted, declined, completed without an award, and awarded by an organization that does not own the project: read it before, not after.
- A second vendor, only invited on the same project, does not read a document the awarded vendor reads.
- Documents shared with one assignment read the same before and after, at every status. The agency, the service role, an unrelated user and a signed-out visitor are unchanged.
- Apply, apply again, down, down again (refused) and up again behave as intended. The down file restores 122's rule exactly.
- 14 wrong starting states are refused with nothing changed. Five deliberately broken versions of the body are all caught.

**What the local copy cannot prove.** It is rebuilt from a snapshot of the live structure on a newer Postgres version, with stand-ins for sign-in and storage and fictional rows. Live rows, changes since the snapshot and two sessions writing at once are untested. The pre-apply test and the read-only queries in the file's header answer those.

Two effects to know about:

- A vendor without an award can no longer upload a document marked `all_partners` and read it back in the same request. No screen does this.
- `/api/documents/[id]` answers 403 to every vendor for an `all_partners` document with no assignment, even an awarded vendor. That was already so and is not changed.

## Checks

| Check | Result |
|---|---|
| `pnpm exec tsc --noEmit` | Pass |
| `pnpm build` | Pass, exit code 0 |
| Lint on touched files | No new errors. The Lightning page has the same 4 errors and 1 warning as before |
| `check-identity-columns.mjs --guard` | Pass |
| `check-org-id-reads.mjs --guard` | Fails only on `app/api/marketplace/discoverable/route.ts`, untouched here and already failing |
| Unit test files | **Not run**: the command needed an approval |
| Browser | **Not checked** |

## Browser check

1. As the agency, select a project that has a budget and open Lightning RFP. The budget box is empty.
2. Tick "release budget" with the box empty. The "No budget will be shared" line appears. Type a figure and it goes away.
3. Open the vendor pool with an account that has colleagues. The colleague filter appears.
4. As an awarded vendor, submit a status update. The agency receives the email with the project name.
5. As the agency, open that project and click Resolve on the update. It resolves and the vendor receives the email.

## Left for the owner

1. **Finish B** with the command above.
2. **Run the unit tests**: `npx -y tsx` on each of `lib/server/vendor-projects.test.ts`, `lib/server/db-refusal.test.ts`, `lib/email.test.ts`, `lib/rfp-vendor-text-check.test.ts`, `lib/agency-invite-request.test.ts`. None of the code they cover was changed.
3. **Apply 122, 126, 127 in that order**, each by its own header.
4. **Vendor messages look blocked by a separate defect.** The vendor half of `projects/[id]/messages` POST filters on `partnerships.vendor_org_id` while the join is named `partnership`. From reading the code, that gives a 403, so the vendor to agency message email will not start. Not fixed, and not proven.
5. **Some new organizations may get no email.** The recipient lookup assumes an organization's id equals its founding user's id, which may not hold for organizations created after migration 079. Already so.
6. **122's own final check cannot fail for its document rule**: the text it looks for was already there before 122. 127 counts occurrences instead.

Commands refused and not worked around: `git rm` for B, `npx tsx` for the unit tests, one `find` outside the working folders, and a few combined shell commands and in-place `sed` edits (the edits were made with the normal file editor).
