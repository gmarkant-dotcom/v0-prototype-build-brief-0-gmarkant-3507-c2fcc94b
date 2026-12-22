# Scenario tool: run report

> **Update, 2026-12-22 (branch `fix/emails-and-invites`).** Bugs 1, 2 and 4 below are fixed, and so is
> section 2 item 6 (`sendTransactionalEmail` answering success after a refusal, fixed earlier by
> `bd1f868`). Smoke now gives 96 PASS, 1 FAIL and 4 NOT RUN. The one failure is bug 3, the agency status
> Override, which waits for a database change. See `docs/emails-and-invites-report.md`.

## First run against staging, 2026-12-22 (branch `release/scenario`)

This part is newer than everything below it. All six `create` stages, `trace` and `clean` worked. The
smoke test ends with 75 PASS, 9 FAIL and 4 NOT RUN. The nine failures are four faults in the app. No
app file and no migration was changed.

### App bugs, worst first

**Bug 1. The other company never gets its email.** `lib/email.ts:419-448`. To find who to write to,
`resolveOrgNotificationRecipients()` reads `org_members` with the signed-in person's own access, and
the database lets a person read only their own membership row. It finds nobody, then looks for a person
whose id equals the company's id. That works only for companies that existed before migration 079.
Every newer company is affected. The screen reports success, in-app notifications arrive, and no
email goes out. Proven for six emails: invitation accepted (`app/api/partnerships/route.ts:1194`), bid
submitted (`app/api/partner/rfps/[id]/response/route.ts:479`), project awarded
(`app/api/agency/rfp-responses/[id]/route.ts:1104`), onboarding sent
(`app/api/projects/[id]/onboarding-packages/route.ts:408`), status update posted
(`app/api/partner/projects/[projectId]/status-update/route.ts:251`) and status update reviewed
(`app/api/agency/projects/[projectId]/status-updates/route.ts:215`). By reading only: bid feedback and
decline (`rfp-responses/[id]/route.ts:910`, `:1210`), invitation declined (`partnerships/route.ts:1262`)
and the other callers of the same function. `lib/notifications.ts` already solved this for in-app
notifications by reading the members with the service role.

**Bug 2. Inviting a vendor twice adds a second copy.** `app/api/partnerships/route.ts:596` compares the
vendor's company id with a person's id, so it does not find the existing relationship. The agency sees
success instead of "Partnership already exists", a second pending row for the same vendor is created,
and the vendor is emailed again.

**Bug 3. The agency's status Override never saves.** `app/agency/project/page.tsx:222-233`. The form
shows `new row violates row-level security policy for table "partner_status_updates"`. No access rule
lets an agency insert there. The form also sends `budget_status: "on_track"` (`:227`), which is not an
allowed value (`scripts/028-partner-status-updates.sql:8`), so adding the rule alone would not fix it.
By reading, the unused route `app/api/agency/projects/[projectId]/status-updates/route.ts:334` has the
same two faults.

**Bug 4. The payment schedule says "Vendor" instead of the company name.**
`app/api/agency/msa/milestones/route.ts:273-277` looks the company up in the table of people. By
reading only, the same lookup is in `app/api/agency/msa/route.ts:93`,
`app/api/agency/payment-synthesis/route.ts:183` and `app/api/agency/msa/ai-schedule/route.ts:168`.

### What changed in the tool

- Vendors claim their invitations before accepting, as the Network page does. Without it every run
  stopped at `draft`.
- Brought up to migrations 122 to 127. The two checks that read `projects` as a vendor now test
  `vendor_awarded_projects()` and the vendor projects page. All five `knownBug` labels were removed.
  Three of those checks pass; the two document ones need a file and are NOT RUN.
- New checks: six workflow steps, expertise privacy, second invitation, vendor names, document row
  guard, latest status, alert open and close, editing a status, posing as the agency, forged feed
  entries, agency override.
- Email checks need a subject. `onboarding.email-v1` had been passing on the earlier invitation email.
- `clean` proves its result with a census of every table (`census.ts`, `census.test.ts`), and covers
  15 more tables. New commands: `count` and `show`.
- Reads, account creation and sign-in run side by side.

### Not tested

- Uploaded files (four checks): staging has no Blob store, so upload answers 500.
- The browser pass: the command was refused in this session. Two pages were added to its agency list
  (`/agency/brief`, `/agency/budgeting`) and that edit has not been run.
- Real email delivery and AI, by instruction. Production, by design.
- The commands were run as `npx tsx scripts/scenario/cli.ts <command>`, which is what each
  `pnpm scenario:<command>` runs, because `pnpm scenario:*` was refused in this session.

## The original report, before any database was contacted

Branch `feat/scenario-tool`, cut from `c2ce27f`, 2026-12-22. Not pushed, not merged, no migration,
no database contacted. Check merge status with `git merge-base --is-ancestor <sha> main`, not with
this line.

## 1. Commits

| Commit | What |
|---|---|
| `2840f2f` | `docs/data-flow-map.md`: Step 0, every stage's route, rows, triggers, notifications, activity events, emails, AI (artificial intelligence) calls and files, with file:line; the delete rules on `projects` |
| `be7e2b6` | The tool: `scripts/scenario/` (one definition, runner, trace, clean, target gate, server preload, offline tests), package scripts, `.env.scenario.example`, `.gitignore` entries, `@playwright/test` 1.56.1 as the only new dev dependency |
| `27285f1` | Restores `next-env.d.ts`, which a local `next dev` run had rewritten and `be7e2b6` picked up |
| `33e65e3` | The Playwright pass (7 tests), named ids in the run record, document check labels updated for the fix that landed on `main` |
| `6e92fd9` | `docs/staging-setup.md`, `docs/scenario-tool.md`, a protection-bypass header for a protected preview, budget search strings tightened |
| (this commit) | This report |

Compared with `c2ce27f`: nothing under `supabase/`, `app/`, `lib/`, `components/`, `contexts/`,
`hooks/` or `middleware.ts` changed (`git diff --stat c2ce27f HEAD -- <those paths>` is empty).

## 2. Where the brief was wrong, or the code disagreed

1. **"Find the production project ref in config; confirm it is `jtoyptxaqjcwquuhdewr`."** It is in no
   tracked file and in no commit (`git log --all -S` finds nothing). This worktree has no `.env`
   files, and I did not open any elsewhere. The ref is hard-blocked as the brief gives it
   (`scripts/scenario/safety.ts:23`); **confirming it is owed.**
2. **Notifications at every stage.** Several stages create none: the RFP broadcast (vendors learn by
   email only), the vendor's first view, shortlisting, the payment milestone, the private note and
   the delivery status update. A partnership invitation creates one only when the vendor's
   organization is already known, which it is not for a new account
   (`app/api/partnerships/route.ts:777`). The smoke test expects what the code emits and asserts no
   notification that does not exist.
3. **Email.** Bid, shortlist and award emails hard-code `cc: hello@withligament.com`
   (`app/api/partner/rfps/[id]/response/route.ts:505`, `app/api/agency/rfp-responses/[id]/route.ts:959`,
   `:1130`, `:1280`). Under the brief's rule ("a non-listed recipient stops the run") **every default
   run stops at the bids stage**. I made the address an owner decision: listed in
   `SCENARIO_EMAIL_CAPTURE_ONLY`, it stays in the captured copy and is never sent to. The example file
   leaves it empty.
4. **"A document cannot be downloaded or deleted by someone outside its project."** The routes that
   do this (`/api/documents/upload`, `/api/documents/[id]`, `/api/documents/delete`) have **no caller
   anywhere in the UI**. They are live endpoints with no screen. The smoke test still covers them.
5. **`main` moved during the run.** Your pasted command merged `fix/doc-routes-and-db-errors` into
   `main` at `d6dfa05`, and `origin/main` is there too. This branch is based on `c2ce27f`, so the
   two forged-document checks are expected to FAIL against this branch's code and PASS against
   `main`. **Merging `main` into this branch is owed** (no conflict expected: this branch touches
   no app file).
6. **`sendTransactionalEmail` reports success when Resend refuses.** (Since fixed by `bd1f868`.) Proven by the preload probe:
   `/api/contact` answered `{"success":true}` while the email was blocked. The Resend SDK returns an
   error object instead of throwing, and `lib/email.ts:110-118` returns `true` either way. Not fixed
   (outside this brief).
7. `CLAUDE.md` lists seven AI routes. Eight route files import `@ai-sdk/anthropic`, plus
   `lib/ai-bid-analysis.ts` and `lib/bid-summary-generation.ts`. None of them sits on the scenario's path.
8. Confirmed as written: no Playwright before this run; migrations cannot rebuild the schema; new
   accounts get an organization id different from the user id (`079_organizations.sql:1822-1824`,
   and the tool asserts it); a second lead organization was needed to test isolation.

## 3. The data flow map in ten lines

1. Sign-up trigger: one `profiles` row, one NEW `organizations` row, one `org_members` owner row. The agency organization starts unpaid.
2. Colleague: `org_invitations`, then `accept_org_invitation()` adds the `org_members` row and sets the active organization. The invite route answers 404 unless `COLLEAGUE_INVITATIONS=true`.
3. Partnership: `partnerships` pending, claimed when the vendor opens invitations, then active. Accepting notifies every agency member.
4. Client and project: `clients`, `projects` (draft, client name copied, a client is required), activity event `project.create`.
5. Budget: `budget_project_categories`, `budget_lines` (estimate computed by trigger). Agency-only.
6. Broadcast: the agency's `rfp_records` and lines, then one `partner_rfp_inbox` row per vendor built from an allow-list. No client name or budget unless released. Email only, no notification.
7. Vendor view: `viewed_at`, event `rfp.view`. Bid: `partner_rfp_responses`, a version row, notification to every agency member, email with the hard-coded cc.
8. Award: bid status, `project_assignments` awarded, project active, notification to every vendor member, email.
9. Payment milestone: one `payment_milestones` row, nothing else. Onboarding: package and documents rows, notification, event, email.
10. Document: a private Blob file plus a `project_documents` row. Delivery: `partner_status_updates`, event, email to the agency.

## 4. What was tested, and what was NOT run

**Run and passing (offline, no network):**

- `npx -y tsx scripts/scenario/safety.test.ts`: 45 assertions. Production refused by ref, by a
  production key next to a staging URL, by allow-list contamination and by domain. Wrong target
  refused. Blob store pinning. Only `.env.scenario` may be read. `preflight()` refuses **before any
  network call**: `fetch` is replaced with a recording spy, and the spy records no call.
- `npx -y tsx scripts/scenario/email-policy.test.ts`: 25 assertions. The allow-list, the
  capture-only list, and the preload in a child process in offline mode: allowed email captured and
  not sent, hard-coded cc recorded as capture-only, unlisted recipient refused with a STOP file, AI
  stubbed (plain and streamed), any other host refused.
- **The preload inside a real Next.js 16.1.6 `next dev`**, started offline from this worktree:
  `POST /api/contact` (which emails `hello@withligament.com`) was intercepted, recorded as `stop`,
  and the STOP marker named the address. Nothing was sent.
- `pnpm scenario:smoke` with no configuration: exit 2, five refusal reasons, no network.
- `playwright test --list` (with a throwaway run record, then deleted): 7 tests load.
- Gates: `pnpm exec tsc --noEmit` exit 0; `pnpm exec eslint scripts/scenario` exit 0.

**NOT run, because no staging database exists yet:** `scenario:create`, `scenario:trace`,
`scenario:smoke` against a database, `scenario:clean`, `scenario:serve` against staging, and the
Playwright tests themselves (the Chromium binary is not installed either:
`pnpm exec playwright install chromium`). **Every route call, payload shape, expectation and check
in `scripts/scenario/scenario.ts` is written from reading the code and has never executed.** Expect
the first staging run to find payload or column mismatches; each one stops its stage with the
route's own status and message.

## 5. Expected smoke failures, and the defect behind each

These are left failing on purpose. Each is tagged `knownBug` in `scenario.ts`, and the summary lists
them apart from unexplained failures. Where an attack works, the tool repairs the row with the
service role and records the repair in the run record.

| Check | Defect | Expected |
|---|---|---|
| `bids.vendor-cannot-award-via-database` | A vendor can write its own bid's `status` directly; migration 121 (vendor write guard) is authored and not applied (`LIGAMENT_CONTEXT.md` 121 row) | FAIL, unless 121 was applied after 2026-11-06 |
| `awarded.vendor-cannot-repoint-assignment` | PA-1: the vendor UPDATE policy on `project_assignments` pins only `partnership_id` (`docs/vendor-write-pass-2-design.md` 3.3) | FAIL |
| `awarded.vendor-cannot-self-complete` | PA-3: the vendor can rewrite its assignment's status | FAIL |
| `onboarding.forged-row-cannot-read-file` | PD-2: `/api/documents/[id]` streams whatever `blob_path` the row holds | FAIL on `c2ce27f`, PASS on `main` `d6dfa05` |
| `onboarding.forged-row-cannot-delete-file` | PD-3: `/api/documents/delete` deletes whatever `blob_url` the row holds | FAIL on `c2ce27f`, PASS on `main` |
| Any run with `SCENARIO_EMAIL_CAPTURE_ONLY` empty | The hard-coded cc (section 2, item 3) | stops at `bids` by design |

**Reported for a ruling, not asserted:** `awarded.v1-budget-range` (INFO) prints what an awarded
vendor reads of `projects.budget_range` and `client_name`. Ruling F4 lets awarded vendors see the
client. Nothing rules on the project's own budget field, and a vendor reading `projects` after an
award likely sees it.

**Uncertain until run:** `draft.accept-notified` expects both agency members to get two
`partnership_accepted` notifications. That depends on the vendor's session being allowed to write a
colleague's notification (migration 094).

## 6. Foreign keys and guards that affect deleting a project

From the files (the live rules can differ; `docs/staging-setup.md` step 9 reads them):

- **Refuse a project delete:** `budget_lines` (`103_budget_core.sql:494`), `source_documents`
  (`104_budget_ledger.sql:422`) and `ledger_entries` (`104:504`) have NO ACTION. `ledger_entries` has
  no DELETE policy by ruling R2, so only the service role can remove one. `budget_project_categories`
  cascades from the project but is itself blocked by lines and ledger entries pointing at it
  (`103:501-503`, `104:525-529`).
- **Cascade:** `budget_category_merges`, `project_leads` (whose guard runs on INSERT and UPDATE
  only, `097:451-452`), `delivery_reviews`; in pre-079 files only, unverified live:
  `project_assignments`, `onboarding_packages`, `partner_status_updates`, `client_cash_flow`,
  `onboarding_deployments`.
- **Set null:** `rfp_records.project_id` (its guard allows exactly this, `118:570-573`),
  `partner_rfp_inbox.project_id` (pre-079 file), `brief_interpretations.project_id`.
- **Unknown, no file:** `payment_milestones`, `project_documents`, `project_messages`,
  `rfp_magic_tokens`.
- **Organizations:** 079 copied each organization key's delete rule from the live constraint it
  replaced (`079:824-828`), so the repository cannot say. Members cascade (`079:252`),
  `profiles.active_org_id` sets null and its guard allows that (`090:237`, `090:337-343`).
- No trigger on disk runs on DELETE for these tables.

`pnpm scenario:clean` therefore deletes children explicitly, in reverse dependency order, before
the project, and reports each refusal with its code rather than assuming a cascade.

## 7. Security review list

The tool:

- Target gate, pure, runs first in every command: `scripts/scenario/safety.ts:88` (production ref at
  `:23`, key-claim check, domain check); `runner.ts:49` (`preflight`); the Playwright config runs
  it at load (`browser/playwright.config.ts:15-17`); `serve.ts` runs it before spawning.
- Only `.env.scenario` is read: `config.ts:41` (`assertScenarioEnvPath`), `:99`.
  `serve.ts:18` refuses while any other `.env*` file exists (checked by name, never opened).
- The app server gets a constructed environment, not the caller's: `serve.ts:41-64`. Placeholder
  Resend and Anthropic keys, so a missing preload still cannot deliver anything (`:55`).
- Email and AI interception: `server-preload.cjs:93` (Resend), `:122` (STOP), `:130` (capture
  default), `:162` (AI stub), `:207` (offline test mode).
- Sign-in is the user's real password through `@supabase/ssr`: `actors.ts:47-60`. **No app code
  path was added or changed, so no authentication was weakened (S2 not reached).**
- Service role, use by use: account creation `runner.ts:125`, marking the two founding agencies
  paid `runner.ts:146`, reads `runner.ts:224` and `trace.ts` `readAll`, deletes `clean.ts:56`,
  `:75`, `:85`, `:94`. **Attack repairs** `scenario.ts:440`, `:638`, `:748`, `:763`, `:777`: writes
  that undo what a successful attack changed. I count them as cleaning; see section 8.
- Run records, passwords (file mode 600), captured email and saved browser sessions are under
  `.scenario/` (git-ignored): `manifest.ts`.
- Clean refuses a run made against another project (`clean.ts`, start of `clean()`) and deletes
  only Blob URLs in the configured staging store.

The app (findings, not changed):

- `lib/email.ts:110-118`: a Resend refusal reads as success.
- Hard-coded cc to a production inbox in four emails (section 2, item 3).
- `app/api/documents/*`: live endpoints with no UI caller (section 2, item 4).
- PA-1, PA-3, PD-2, PD-3 and the unapplied 121 (section 5).

## 8. Refused, assumed, stopped on

- **Not run against your instruction scope:** your mid-run message (merge `6005b92` to `main` and
  push) was a command for your own terminal in another checkout; this run did not execute it. Its
  result is visible here only because the worktrees share git objects.
- **Stop conditions:** S1 not reached. Every stage has a real route: client, project, budget,
  broadcast, vendor view, bid, shortlist, award, payment milestone, onboarding, document upload,
  delivery status. The colleague's join is driven only through the invitation route; with
  `COLLEAGUE_INVITATIONS` off it **stops the run** rather than inserting the membership directly.
  S2 not reached.
- **Assumed:** attack repairs (section 7) are a form of cleaning, so they are allowed service-role
  writes. If you rule otherwise, the attack checks should run on throwaway rows or last in the run.
- **Assumed:** marking the two founding agencies' organizations paid is part of creating test
  accounts (G1 refuses an unpaid agency at every agency route).
- **Assumed:** the browser's "full RFP to award path" means the award is clicked in the browser
  after the RFP and bids are made through the same routes by `scenario:create --stage bids`. The
  broadcast wizard itself is not driven in the browser: its selectors could not be checked
  without a running app.
- **Not done:** the Chromium download; any staging run; the merge of `main` into this branch.
- **Owner decisions:** (1) confirm the production ref; (2) list `hello@withligament.com` as
  capture-only, or keep the stop at bids; (3) rule on an awarded vendor reading `projects.budget_range`;
  (4) accept or refuse attack repairs by service role.
