# LIGAMENT_CONTEXT.md
Read this file at the start of every session before writing any code.

---

## Project Overview

Ligament is an AI-powered vendor orchestration SaaS platform for independent
creative and production agencies. It operates as a DBA under Liveligood, Inc.
Lead agencies use Ligament to manage partner agencies across RFP broadcast,
bid management, onboarding, active engagements, and cash flow.

**Live site:** https://www.withligament.com
**Stack:** Next.js 16 / Supabase / Vercel / Resend / Anthropic API / Vercel Blob / Supabase Storage
**Package manager:** pnpm
**Coding tool:** Cursor
**Deployment:** Vercel (project: lig0330up) - deploy via `git push` only, never via Vercel CLI

---

## Test Accounts

| Role | Email | Notes |
|------|-------|-------|
| Lead Agency | gmarkant@gmail.com | Primary test account, is_paid=true, **is_admin=true** (corrected Aug 13, 2026 - live query returned two accounts with is_admin=true, this one and greg@withligament.com; the previous "is_admin=false" here was stale and made the admin-panel access rules look narrower than they are) |
| Partner Agency | gmarkant@icloud.com | Primary partner test |
| Partner (manual) | gmarkant+partner8@gmail.com | Gmail plus-address, lands in gmarkant@gmail.com |
| Partnership ID | c0851865-8bb0-4417-aaf0-9185d1c83c7f | Active partnership between above accounts |

---

## Row level security: the snapshot is authoritative, this file and the migrations are not

`docs/schema-snapshot-2026-08-13.md` is a `pg_policies` dump taken directly from the live
database. **It is the only trustworthy record of what policies exist.** Read it before
writing anything that depends on a policy.

The on-disk migration history cannot reproduce the live database. The evidence, collected in
`docs/organizations-m1-discovery.md` (Finding Zero):

- Migrations 001-038 are not in `supabase/migrations/` at all - they are in `scripts/`, under
  a different naming convention.
- The live `projects` policies (`projects_agency_select` and four others) appear nowhere in
  this repository. They were applied out of band. A migration that drops the on-disk names
  will silently no-op.
- Migration 077 carried a "NOT APPLIED" header while its policy was live. 048 is documented as
  applied with no file on disk. 073 exists on disk but was never applied (catalog-verified
  2026-10-09: `delivery_reviews` has no `shared_with_vendor` column).
- `rfp_magic_tokens`, `msa_agreements`, `payment_milestones` and `partnership_profile_context`
  have no `CREATE TABLE` anywhere in the repo.

Two consequences worth knowing before touching data access:

1. **`profiles` has no admin UPDATE policy.** Its only UPDATE policy is "Users can update own
   profile", `qual (auth.uid() = id)`. Any browser-side write to another user's profile row
   matches zero rows and is reported as success. This is why the admin panel's toggles go
   through `PATCH /api/admin/users/[userId]/flags` and not through the browser client.
2. **An agency cannot read most invitees' profiles.** `profiles` SELECT is limited to your own
   row, `is_discoverable = true`, and profiles linked by an existing partnership. Any "does
   this person already have an account" check must run server-side with the service role - see
   `lib/server/account-existence.ts`.

---

## Migration Log (001-129)

| Migration | Description |
|-----------|-------------|
| 001-038 | Core schema (see legacy handoff docs) |
| 039 | Dual-role accounts - PENDING (not yet applied, backlog) |
| 040 | company_website column on profiles |
| 041 | response_deadline on partner_rfp_inbox |
| 042 | partner_intent and intent_set_at on partner_rfp_inbox |
| 043 | viewed_at on partner_rfp_inbox |
| 044 | invite_token, invite_token_expires_at, claimed_at, nda_gate_enforced, nda_confirmed_at, agency_nda_notified_at on partner_rfp_inbox |
| 045 | RLS policy - partners can claim partnership by email |
| 046 | CREATE INDEX IF NOT EXISTS idx_projects_agency_id ON projects(agency_id) |
| 047 | Added secondary_role text, active_role text to profiles. Backfilled active_role = role |
| 048 | **MISSING FROM DISK** - no `048_*.sql` file exists in `supabase/migrations/`, despite this row and a "migration 048" prose reference elsewhere in this doc claiming it added `company_logo_url text` to `profiles`. That column does exist live (used throughout `agency-layout.tsx`/`partner-layout.tsx`), so the change was almost certainly applied directly in the Supabase SQL Editor without ever being committed as a file - a real gap between this doc's migration history and what the repo can reproduce from source. If this is ever rebuilt from scratch, add `ALTER TABLE profiles ADD COLUMN IF NOT EXISTS company_logo_url text;` back as a real migration file before relying on the numbered sequence again. |
| 049 | Added company_linkedin_url text, personal_linkedin_url text to profiles |
| 050 | Added default_nda_url text to profiles |
| 051 | Added msa_confirmed_at timestamptz, msa_confirmed_by uuid to partnerships |
| 052 | Added payment_terms_requests jsonb (default '[]') to partnerships |
| 053 | Created partner_vouches table for the "Triple-Vouched" feature (voucher_agency_id, vouched_partner_id, unique pair). RLS: open SELECT for counting (no identifying info exposed), agencies can INSERT/DELETE only their own vouch |
| 054 | Created brief_interpretations table (Creative Treatment Analysis results: timeline/budget/campaigns/directors jsonb results per brief, owned by user_id). RLS: users manage their own rows. Added interpretation_id uuid (references brief_interpretations) to rfps |
| 055 | Added project_id uuid (references projects, on delete set null) to brief_interpretations, plus an index on it |
| 056 | Replaced the handle_new_user() trigger so every new signup defaults to role='agency', active_role='agency', secondary_role='partner', is_paid=true (dual-role access by default); backfilled the same defaults onto existing profiles missing secondary_role or with is_paid false/null |
| 057 | Magic link guest RFP flow: dropped NOT NULL on partner_rfp_responses.inbox_item_id and .partner_id; added scope_item_name/scope_item_description text to rfp_magic_tokens; unique index on rfp_magic_tokens(agency_id, project_id, vendor_email) |
| 058 | Added submitted_at timestamptz to partner_rfp_responses (backfilled from updated_at); required for the guest "Edit Bid" flow to re-stamp submission time |
| 059 | Added reference_materials jsonb (default '[]') to rfp_magic_tokens; Lightning RFP files/links shown on the guest response page |
| 060 | Business Criteria / Procurement Requirements: added business_criteria jsonb (default '{}') to profiles, business_criteria_required jsonb (default '{}') to rfp_magic_tokens, business_criteria_responses jsonb (default '{}') to partner_rfp_responses. Shape shared via lib/business-criteria.ts. Applied and verified - all three columns confirmed jsonb. |
| 061 | Magic link auto-add to partner pool: added profile_status text (default 'active') to partnerships (partner_email already existed pre-migration-log, not re-added); added pool_status text and domain_match_profile_id uuid (references profiles) to rfp_magic_tokens. APPLIED (confirmed against live data Aug 11, 2026 - live token rows hold real pool_status values, and partnerships.profile_status is populated; this row previously read "WRITTEN, NOT YET APPLIED"). |
| 062 | Email import (partner pool seeding), Phase 1 Google/Gmail: created email_connections table (user_id references auth.users, provider check 'google'/'microsoft', encrypted token columns, scan_status/scan_results/status enums, scan_run_token uuid for guarding against overlapping scan runs), RLS policy user_id = auth.uid(). WRITTEN, NOT YET APPLIED. |
| 063 | Partner pool state redesign: added invitation_sent_at timestamptz to partnerships (distinguishes Invited from Discovered on /agency/pool); conditionally widens partnerships.status check constraint to include 'removed' if one already exists (a no-op guard - status appears to be unconstrained text pre-migration-log). WRITTEN, NOT YET APPLIED - run in Supabase SQL Editor before deploying app/agency/pool/page.tsx's three-section redesign and the invitation_sent_at wiring in app/api/partnerships, app/api/agency/rfp/magic-link, app/api/agency/pool/resend-invitation, and app/api/rfp/guest/[token]. |
| 064 | Bid Management rebuild Phase 1: added ai_summary_short, ai_summary_detailed, ai_summary_generated_at to partner_rfp_responses; created bid_decompositions (per-bid AI cost breakdown, unique on response_id) and bid_comparisons (cached multi-bid comparison narrative, unique on agency_id + response_ids_hash). RLS on both new tables matches client_cash_flow's pattern - single FOR ALL policy, agency_id = auth.uid(). APPLIED. |
| 065 | Bid Management Phase 2 (scoring framework): created bid_scoring_criteria, bid_scoring_templates, bid_evaluations (unique on response_id), bid_evaluation_scores (unique on evaluation_id + criterion_id); added composite_score numeric to partner_rfp_responses. RLS on the first three tables matches 064's pattern (agency_id = auth.uid()); bid_evaluation_scores has no agency_id column per spec, so its policy reaches through an EXISTS subquery against bid_evaluations.agency_id instead. APPLIED. |
| 066 | Bid Management Phase 3 (Delivery Performance): created delivery_reviews (unique on project_id + partnership_id, links to project_assignments and partner_rfp_responses, scored against the same bid_scoring_criteria) and delivery_review_scores (unique on review_id + criterion_id); added reliability_summary text, reliability_summary_generated_at timestamptz to partnerships. RLS matches 065's bid_evaluations/bid_evaluation_scores pattern exactly, plus an added partner-facing SELECT policy - partners may read their own delivery_reviews rows where status = 'complete', reached through partnerships.partner_id. APPLIED. |
| 068 | Partner import (spreadsheet + manual Add Partner fix): added contact_name text, company_name text, phone text, website text to partnerships - ghost/unclaimed (Discovered) rows have no profiles row to join, so these four columns are the only place to persist that data pre-claim. Discipline/type and any unmapped import fields deliberately have no dedicated column; they're namespaced into the existing partnership_notes jsonb instead, alongside the {blacklisted} flag already stored there. No RLS changes - existing partnerships policies are row-level. APPLIED. |
| 069 | Bid action timestamps (P14): added shortlisted_at, declined_at, meeting_requested_at (all timestamptz, nullable) to partner_rfp_responses. Set going forward in app/api/agency/rfp-responses/[id]/route.ts's PATCH handler, the only write site for these status transitions, on the transition into each status only. No backfill - historical transitions have no known time. APPLIED. |
| 070 | Terms Alignment Phase 1: added require_terms_disclosure boolean NOT NULL DEFAULT true to partner_rfp_inbox and rfp_magic_tokens (the two RFP creation flows have no shared config record, so each gets its own column; default is intentionally retroactive - every already-broadcast RFP starts requiring disclosure from the next bid/edit onward). Added terms_disclosure jsonb NULL to partner_rfp_responses (structured four-term disclosure: payment, kill_fee, ip_rights, rate_validity - shape in lib/terms-disclosure.ts) and default_terms jsonb NULL to profiles (partner's saved defaults, prefilled on future bids). Supersedes the ad-hoc partner_rfp_responses.payment_terms block in both bid forms going forward; that column and its legacy display are left untouched for old bids. No RLS changes - existing policies on all four tables are row-level. APPLIED. |

### Migrations 071-115: status of record, 2026-10-12

**2026-10-12: the owner ran a catalog query. Applied: 071-072, 074-100, 102, 105-114. NOT applied:
103, 104 (and 115, authored this run). Never applied, never apply: 073, 101.** That supersedes every
"unverified" and "applied per owner" status in the table below, which is kept as written on
2026-10-09 with the 2026-10-12 status in the Status column. 113 and 114: pre-apply tests 21/21 PASS,
applied and verified. **Next free migration number: 116.** Full record:
`docs/state-of-record-2026-10-12.md` (identical to the CURRENT STATE section of
`docs/roadmap-state.md`).

**Later on 2026-10-12 (owner-verified by catalog query): 115, 103 and 104 are applied and verified.**
That supersedes "NOT applied" above for those three. **The budget spine is live in the database.**
The budget UI is being built on `feat/budget-ui`, which is not merged. After 104: 155 public policies;
no DELETE policy on `ledger_entries` or `source_documents`; the vendor document policy allow-list is
`active` and `suspended`. Next free migration number is still **116**.

**2026-10-14: 116 is applied and catalog-verified** (pre-apply test 40/40 PASS; 4 nullable columns;
trigger `budget_lines_compute_estimate` BEFORE INSERT OR UPDATE FOR EACH ROW; SECURITY INVOKER;
search_path pinned; anon and authenticated cannot EXECUTE; 155 policies unchanged; `budget_lines` 4
policies). **Next free migration number: 118.** Full record: `docs/state-of-record-2026-10-12.md`.

**2026-10-14: 117 is applied and catalog-verified** (`117_budget_line_kind.sql`; pre-apply test 29/29
PASS; `budget_lines.fee_or_cost` text, nullable; CHECK allows NULL, 'fee', 'cost'; 0 lines given a
kind; 155 public policies; `budget_lines` 4 policies; 116's trigger intact). The owner's first run of
the pre-apply test failed with 42725 (`text || "char"` on `pg_trigger.tgenabled`); the repository
copy now casts it to text (F4, `feat/budget-kind-defaults`). **Next free migration number: still 118.** RFP record: 118 to 120.

**2026-10-14 (feat/rfp-record-a): R-D3 re-tag applied; 118 authored, NOT applied.** The owner applied
the R-D3 re-tag on 2026-10-14 with **data-fix v2, pinned to project category `e57719fe` and template
category `42a8ab0a`**, after **v1 failed with 42P01**. v2 is not in this repository (the
`supabase/data-fixes/2026-10-14-retag-categories_*.sql` files here are v1). **118**
(`118_rfp_records.sql`, the agency-owned RFP record) is authored with its down file and pre-apply test
(82 assertions then; 97 since F1's closure below; not run). **Next free migration number: 118 until it is applied; the next to author
is 119.** Order: RFP record A / 118, B / 119, C / 120, then the actuals feeder (121 or later). Owner
rulings 2026-10-14: RFP record D1-D9 all approved as proposed (`docs/rfp-source-of-truth-design.md`
section 6); feeder section 7 approved as recommended except the new 2b (entries pending review count
toward Actual; the display note "Actual X, including Y pending review" is proposed, not ruled).

**2026-10-14 (feat/rfp-record-a2): F1 closed in 118, PENDING APPLY.** F1, found 2026-10-14: the 099
vendor UPDATE policy on `partner_rfp_inbox` constrained only `vendor_org_id` and `status`, so a vendor
could rewrite the rest of its own row through raw PostgREST. The owner found no sign of exploitation
across the 97 inbox rows. Owner rulings O1 (vendor allow-list: `status`, `updated_at`, `viewed_at`,
`partner_intent`, `intent_set_at`, `agency_nda_notified_at`; everything else refused, new columns
included) and O2 (a vendor may set `vendor_org_id` and `claimed_at` only when claiming an unclaimed row
for one of its own organizations with `claimed_at` in the same update; never again once claimed) are
rule (4) of 118's `partner_rfp_inbox_link_columns_guard`. That also closes the 099:783-790 re-claim gap.
**F1 stays open in production until 118 is applied.** 118: `COMMIT;` at line 924; pre-apply test 97
assertions. Any new vendor write to `partner_rfp_inbox` must be added to that allow-list (an owner
ruling), or it fails with 42501. Details: `docs/rfp-record-a-report.md` section 8g.

**2026-10-14 (feat/rfp-record-b): 118 APPLIED AND CATALOG-VERIFIED; F1 CLOSED IN PRODUCTION; 119
authored, NOT applied.** 118 pre-apply test: 96 PASS, 0 FAIL, 1 INCONCLUSIVE by design (C3, no
two-organization user). Catalog after apply: 161 public policies; RLS on `rfp_records` and
`rfp_record_lines` with 3 policies each (authenticated SELECT, INSERT, UPDATE); four guards enabled
(`rfp_records_guard`, `rfp_record_lines_guard`, `partner_rfp_inbox_link_columns_guard` including the F1
vendor deny-by-default rule, `rfp_magic_tokens_link_columns_guard`); 97 inbox rows, none linked. Smoke
test the same day: a Lightning send wrote record `21f9d17d-6b6c-471c-8cfb-931d631b6ca4` (magic_link,
client hidden, broadcast_at set), 1 line, token linked and attached. **Step B** (agency readers read the
record where a row carries `rfp_line_id`, the inbox copy only where it does not; the guest-bid join
prefers `rfp_magic_tokens.attached_inbox_id`; `PATCH /api/agency/rfp-records/[id]` toggles the client on
an existing record) and **119** (`119_rfp_records_backfill.sql`: `rfp_record_set_client_visibility()` and
the backfill) are on `feat/rfp-record-b`. **Next free migration number: 119 until it is applied, then
120.** Report: `docs/rfp-record-b-report.md`.

**2026-10-14 (owner; recorded 2026-10-15 on feat/rfp-record-c): 119 APPLIED AND VERIFIED. NEXT FREE
MIGRATION NUMBER: 120.** Pre-apply 33/33 PASS; dry run and rollback proven. Post-apply: 44 `rfp_records`
(43 backfilled: wizard 23, Lightning 20; plus smoke-test record `21f9d17d`), 112 lines, inbox rows linked
97 of 98, tokens linked 21 of 21 (`attached_inbox_id` set on 6), 0 backfilled records missing
`broadcast_at` or showing the client, 5 unverified single-copy records, 0 rows releasing a client name,
`rfp_record_set_client_visibility` SECURITY INVOKER (`search_path=public, pg_temp`; anon no, authenticated
yes), 161 public policies unchanged. Client toggle verified in the browser on `21f9d17d` both ways (ON
wrote the record, 1 inbox row, 1 token; OFF cleared all three; the snapshot keeps the name). The one
refused row, inbox `04391718-bf70-4d63-a0d6-ea773003b6cc` (closed, 2026-08-18), was refused because its
**token row no longer exists**, not because the token is another organization's; it stays unlinked and
agency readers use the inbox copy fallback for it. **Owner ruling S-A:** no AI bid summary is generated
on vendor or guest submit; the bid saves with the summary pending, and the agency generates it through
`app/api/agency/bids/[responseId]/generate-summary/route.ts` on demand, with a background warm-up on the
bids page (the vendor session must not read `rfp_records`, D1).

**2026-10-15 (feat/rfp-record-c): STEP C AND 120 AUTHORED, 120 NOT APPLIED.** One vendor-copy allow-list
(`lib/rfp-vendor-copy.ts`: projectName, overview, objectives, timeline, business_criteria_required,
budget_categories, nda_link, response_deadline) that every inbox writer builds through. Vendors and guests
get the client name only from `client_name_released` and the budget only from `partner_rfp_inbox.estimated_budget`,
which from step C on carries the line's RELEASED budget (no released-budget column exists on the vendor's
row; agency readers of that column read the record line for linked rows). Vendor and guest reads use
explicit column lists, never `select("*")`. Every token-to-row join is `rfp_magic_tokens.attached_inbox_id`;
no `_magic_token` is written (D8). Ruling S-A is built (pending = `ai_summary_generated_at` NULL; warm-up
at most 2; on demand; idempotent route). **Any new writer of `partner_rfp_inbox.master_rfp_json` must
build it through `buildVendorCopy()` / `pickVendorCopy()`: after 120 the database refuses any other key
(23514).** **Next free migration number: 120 until it is applied, then 121.** Report:
`docs/rfp-record-c-report.md`.

**2026-10-15 (owner; recorded on feat/rfp-client-ux): 120 APPLIED AND VERIFIED. MIGRATIONS 071-120
APPLIED. NEXT FREE MIGRATION NUMBER: 121.** Step C merged at `bb91c4c`. 120: pre-apply 29/29 PASS, none
inconclusive; dry run and rollback proven. Post-apply: 4 functions (invoker, pinned), 2 guard triggers
enabled, 98 inbox rows and 21 tokens, 0 keys outside the allow-lists, `projectName` kept on 98 rows, 161
policies unchanged. Data fix `supabase/data-fixes/2026-10-15-lightning-released-budget_apply.sql` applied
(six Lightning rows given their line's released budget; C7 now 0). **Leak #8 is closed at the field
level; free text the agency writes is the remaining exposure, handled by ruling OV-A.** Owner rulings on
step C findings: F2, F3 accepted (low risk); F4: D3 covers pre-award only, awarded vendors may see the
client; F5 real (B2); F6 accepted; **F7 and F8 parked, do not touch.** **Ruling OV-A: warn at send,
never block** - flag the client's identity (project client name, client profile name, aliases) only
while the client is hidden, and money or percentages always in shared text (overview, objectives, project
name, timeline) and in a line's own description only when its budget is not released; offer an AI
vendor-safe rewrite the agency may accept, edit or ignore. Browser findings B1 (toggle off sent no
request), B2 (free text names client and money), B3 (client control belongs on each RFP). Full text:
`docs/state-of-record-2026-10-12.md`, section dated 2026-10-15.

**Budget fee/cost owner rulings (2026-10-14):**
- **R-K1** A line may carry its own kind (`budget_lines.fee_or_cost`), overriding its category; NULL
  inherits. Every total, margin and export goes by the effective kind.
- **R-K2** Percentages are aggregates; no line is computed from other lines.
- **R-K3** Each category shows its % of the project total.
- **R-K4** An override equal to the category's kind is stored as NULL (inherit), enforced on the server
  in every path that writes a line's kind, moves a line, merges categories or changes a category's
  kind. A dashed (inherited) chip click sets the other kind; a solid chip click returns to inherit.
- **R-D1** Cost is the default. Every new category starts as cost unless a user deliberately marks it
  fee (template editor, project chart, import, composer, AI suggestions).
- **R-D2** Starter templates: 10 categories re-tagged fee to cost; 14 stay fee, including the five
  `brand_design` categories (owner ruled brand-keep).
- **R-D3** Re-tag existing data for test project `e533075f-95f0-414e-bbca-742c7d344aad` and its
  organization's template only, then normalise that project's lines per R-K4
  (`supabase/data-fixes/2026-10-14-retag-categories_*.sql`). **Applied 2026-10-14** with v2 (pinned to
  categories `e57719fe` and `42a8ab0a`) after v1 failed 42P01; v2 is not in the repository.

**Default privileges:** `postgres`'s default privileges in `public` no longer grant TRUNCATE,
REFERENCES or TRIGGER to anon or authenticated; `supabase_admin`'s still do but do not apply to
tables created by migrations. New tables still REVOKE ALL by name and grant only what their policies use.

Statuses (2026-10-09 wording): **applied, catalog-verified 2026-10-09** (owner ran a catalog query in the Supabase SQL
Editor that day) / **applied per owner** (owner's statement, no catalog query recorded) / **not
applied** / **never applied - do not apply** / **unverified** (no 2026-10-09 evidence either way;
older notes are quoted as prior evidence only, not as current status).

| Migration | Status | Description |
|-----------|--------|-------------|
| 071 | applied, catalog-verified 2026-10-12 | Requirement tiers (S4-1): required/preferred priority per business criterion, with a recorded reason when a vendor cannot meet a required item. |
| 072 | applied, catalog-verified 2026-10-09 | Budget structure (Phase 2), re-authored Aug 11, 2026: jsonb budget columns on `partner_rfp_responses` (they exist live). |
| 073 | **never applied - do not apply** | Delivery review sharing (`shared_with_vendor` flag on `delivery_reviews`). Never applied: `delivery_reviews` has no `shared_with_vendor` column. **SUPERSEDED by 111/112 for column privacy and MUST NEVER BE APPLIED.** Its "shared with vendor" idea is a separate product decision that has not been ruled on. Files kept as history: `073_delivery_review_sharing{,_down}.sql`. |
| 074 | applied, catalog-verified 2026-10-12 | Response deadline on `rfp_magic_tokens` for the magic-link / Lightning RFP flow (F2). Prior evidence: confirmed against live data Aug 11, 2026 (live token rows held real `response_deadline` values). The 42703 retry guards in the reading/writing code are kept. |
| 075 | applied, catalog-verified 2026-10-12 | Per-RFP evaluation criteria (Phase 2, P2-3). File header says NOT APPLIED and not settled by the snapshot. |
| 076 | applied, catalog-verified 2026-10-12 | Structured proposal sub-fields + close-bidding-at-deadline (Phase 2, P2-2, P2-4). File header says NOT APPLIED and not settled by the snapshot. |
| 077 | applied, catalog-verified 2026-10-12 | Client profiles (Workstream A). Prior evidence: the "Agencies manage own clients" policy appears in `docs/schema-snapshot-2026-08-13.md`. |
| 078 | applied, catalog-verified 2026-10-12 (do not run again) | Signup role trigger: `handle_new_user()` reads `raw_user_meta_data->>'role'`. **SUPERSEDED - DO NOT RUN** (2026-08-20): 079 PHASE 12 `CREATE OR REPLACE`s the same function with the organization creation added, so running 078 now would remove that and lock out new accounts. Kept as a record of the 056 defect. |
| 079 | applied per owner | Organizations (M1): company identity stops being a user id; also replaces `handle_new_user()` (PHASE 12). |
| 080 | applied per owner | `milestone_events` (the breadcrumb table). |
| 081 | applied per owner | `project_documents` / `project_messages` INSERT policies gain project scoping. |
| 082 | applied per owner | `partner_vouches` containment (stops handing the vouch graph to the anon key). |
| 083 | applied per owner | The two orphaned INSERT policies 079 never dropped. |
| 084 | applied per owner | One partnership per agency-vendor pair, enforced by unique indexes. |
| 085 | applied per owner | Counterparty status boundary: an ended relationship stops disclosing commercial terms. |
| 086 | applied per owner | Member identity and invitations (`profiles.title` and the other M1 pieces needing no ruling). |
| 087 | applied per owner | Partnership vendor identity. |
| 088 | applied per owner | Vendor milestone events (vendor INSERT on `milestone_events`). |
| 089 | applied per owner | Org invitation lifecycle. |
| 090 | applied per owner | Active org (`profiles_active_org_guard`). |
| 091 | applied per owner | Profiles column guard (`profiles_authority_columns_guard`). |
| 092 | applied per owner | Org entitlement (`organizations_columns_guard`). |
| 093 | applied per owner | Partnership claim and column guard. |
| 094 | applied per owner | Notifications colleague scope. |
| 095 | applied per owner | Notification types. |
| 096 | applied per owner | Bid notification scope. |
| 097 | applied per owner | Project leads. |
| 098 | applied per owner | Project roles and vendor tags. |
| 099 | applied per owner | RFP closure. |
| 100 | applied per owner | Milestone inbox pin (replaces 088's vendor INSERT policy). |
| 101 | **never applied - do not apply** | Partnership write guard. Exists only on the unmerged branch `feat/101-partnership-write-guard`; superseded by 102. |
| 102 | applied per owner | Partnership status transitions (vendor status-transition guard). Supersedes 101. |
| 103 | **applied and verified 2026-10-12** (pre-apply test 73 PASS, 0 FAIL, 23 INCONCLUSIVE, all NO SUBJECT: no second agency with a project) | Budget spine: core tables. Catalog after apply: four tables with RLS, 14 policies, ruled grants exact. The grant defect (anon revoked, authenticated not) was fixed on `fix/103-104-rulings` (R7) before apply. |
| 104 | **applied and verified 2026-10-12** (pre-apply test 91 PASS, 13 INCONCLUSIVE all NO SUBJECT, 4 FAIL accepted by the owner as test-expectation errors) | Budget spine: source documents and ledger. W1 and PE3: the vendor insert was refused by 104's guard trigger (23514, its invoker-rights lookup cannot see the project) before the RLS check (42501). AA1 and AA3: archive and unarchive returned 7, not 5, because the live subject's second partnership is on the same project; archiving all of a project's documents is the ruled behaviour. `104_preapply_test.sql` corrected for both (2026-10-12); the migration is unchanged. Catalog after apply: 155 public policies; no DELETE policy on `ledger_entries` or `source_documents`; vendor document policy allow-list `active`, `suspended`. |
| 105 | applied, catalog-verified 2026-10-09 | `partnership_private_notes` (agency-only), backfilled from `partnerships.partnership_notes`. |
| 106 | applied, catalog-verified 2026-10-09 | Nulls `partnerships.partnership_notes` (does not drop it). |
| 107 | applied, catalog-verified 2026-10-09 | `partnership_private_reliability` (agency-only), backfilled from `partnerships.reliability_summary` and `reliability_summary_generated_at`. |
| 108 | applied, catalog-verified 2026-10-09 | Nulls both legacy reliability columns behind a drift guard. |
| 109 | applied, catalog-verified 2026-10-09 | `partner_rfp_response_private` (agency-only): `composite_score`, `ai_summary_short`, `ai_summary_detailed`, `ai_summary_generated_at`. 15 rows. |
| 110 | applied, catalog-verified 2026-10-09 | Nulls those four on `partner_rfp_responses` and adds guard trigger `partner_rfp_responses_private_columns_guard` (enabled, BEFORE INSERT/UPDATE). 0 legacy rows hold a value. |
| 111 | applied, catalog-verified 2026-10-09 | `delivery_review_private` (agency-only): `on_time_notes`, `on_budget_notes`, `client_feedback`, `ai_delta_summary`, `would_work_again`, `budget_variance_pct`. 2 rows. Supersedes 073 for column privacy. |
| 112 | applied, catalog-verified 2026-10-09 | Nulls those six on `delivery_reviews` and adds guard trigger `delivery_reviews_private_columns_guard` (enabled, BEFORE INSERT/UPDATE). 0 legacy rows hold a value. |
| 113 | **applied and verified 2026-10-12** (pre-apply test 21/21) | Role columns guard: a session cannot write `profiles.role`, `secondary_role`; `active_role` only through `set_active_role()` (SECURITY DEFINER, pinned, anon revoked). The paid lead-agency gate (G1) is live in code on `main` (`1a6f53b`). |
| 114 | **applied and verified 2026-10-12** (pre-apply test 21/21) | Hardening: TRUNCATE/REFERENCES/TRIGGER revoked from anon and authenticated on every public table; anon EXECUTE revoked on the six `current_user_*` helpers; WITH CHECK tightened on `delivery_reviews`, `delivery_review_scores`, `msa_agreements`, `rfp_magic_tokens`; `partnerships.reliability_*` guard. |
| 115 | **applied and verified 2026-10-12** (pre-apply test 16/16 PASS) | `public.discoverable_profiles(p_role, p_ids)`: public discovery fields only; drops the whole-row policy "Authenticated users can read discoverable profiles". Catalog after apply: that policy is gone; the function is SECURITY DEFINER, search_path pinned, and anon cannot execute it. |
| 116 | **applied and catalog-verified 2026-10-14** (pre-apply test 40/40 PASS) | Budget line math: `budget_lines.quantity`, `unit_rate`, `multiplier`, `unit_label` (4 nullable columns); trigger `budget_lines_compute_estimate` BEFORE INSERT OR UPDATE FOR EACH ROW sets estimate = round(qty x rate x multiplier, 2) when a rate is set; SECURITY INVOKER, search_path pinned, anon and authenticated cannot EXECUTE; 155 policies unchanged; `budget_lines` 4 policies. |
| 117 | **applied and catalog-verified 2026-10-14** (pre-apply test 29/29 PASS; the owner's first run failed with 42725, and the repository copy of the test now carries the F4 `tgenabled::text` cast) | Budget line kind (R-K1): nullable `budget_lines.fee_or_cost` text, CHECK NULL or 'fee' or 'cost'. NULL inherits the category's kind; effective kind = coalesce(line, category). No backfill, no policy or grant change. Down file drops the column and every override with it. Catalog after apply: text nullable column; CHECK NULL/fee/cost; 0 lines given a kind; 155 policies; `budget_lines` 4 policies; 116 trigger intact. |
| 118 | **applied and catalog-verified 2026-10-14** (pre-apply test 96 PASS, 0 FAIL, 1 INCONCLUSIVE by design: C3; 161 public policies; F1 closed in production) | Agency-owned RFP record: `rfp_records`, `rfp_record_lines` (RLS through the new `current_user_entitled_lead_org_ids()`, paid lead agency only, no DELETE, no vendor policy); D5 snapshot guard and line guard (LG118); five nullable link columns (`partner_rfp_inbox.rfp_line_id`, `client_name_released`; `rfp_magic_tokens.rfp_line_id`, `attached_inbox_id`, `client_name_released`) with a link-column guard (42501 / 23514). Down file refuses while records or links exist unless `ligament.allow_drop_rfp_records = 'on'`. |
| 119 | **applied and verified 2026-10-14** (pre-apply test 33/33 PASS; 44 records, 112 lines, inbox 97/98 linked, tokens 21/21; one row refused: inbox `04391718`, its token row no longer exists) | RFP record backfill and client toggle: `rfp_record_set_client_visibility(uuid, boolean)` (SECURITY INVOKER, pinned, anon revoked; sets the record's toggle and `client_name_released` on every linked inbox row and token in one transaction, P0002 and nothing written when the caller cannot update the record). Backfill: one record per wizard send and per Lightning token (D4, D6), source `backfill`, D2 released = estimated, D3 client hidden, 118 write order, provenance rule (copies must agree or the group is refused; a single copy is built and marked `unverified single copy`; client name from the project). Refuses a second run (LG119). Down file unlinks and deletes backfilled records only. |
| 120 | **applied and verified 2026-10-15** (pre-apply test 29/29 PASS, none INCONCLUSIVE; dry run and rollback proven; 0 keys outside the allow-lists; 161 policies unchanged) | Vendor copy scrub: `rfp_vendor_copy_keys()` and `rfp_token_reference_materials_keys()` (the allow-lists, one copy each, equal to `lib/rfp-vendor-copy.ts`); LG120 pre-flight (no removed value a linked row's record does not hold, no lost token join, only unlinked row `04391718` may lose a value); scrub of the two JSON columns only (removes `_magic_token`); BEFORE INSERT OR UPDATE guards on `partner_rfp_inbox` and `rfp_magic_tokens` for every role (23514). No policy or grant change. Idempotent. Down file drops the guard only; the scrub cannot be restored from it. Deploy step C code first. |
| 121 | **applied and verified 2026-11-06** (pre-apply test 68/68 PASS, none inconclusive; dry run and rollback proven; guard present and enabled, invoker, pinned, no anon EXECUTE; 19 bids and 2 reviews unchanged; 161 policies unchanged; recorded in `docs/state-of-record-2026-10-12.md` section 2026-11-06; `COMMIT;` at line 503) | Vendor write guards (V1). `partner_rfp_responses_vendor_write_guard()`, BEFORE INSERT OR UPDATE, SECURITY INVOKER, pinned, EXECUTE revoked from PUBLIC, anon and authenticated. Vendor sessions only, 118's definition: not the trusted path, and not a lead-organization member before and after. Deny-by-default content allow-list (proposal, budget, timeline, attachments, payment_terms, terms_disclosure, criteria responses and acknowledgments, budget_lines, proposal_sections, partner_display_name, updated_at). Link columns, `submitted_at` and `created_at` fixed; agency feedback and the 069 stamps refused. Status per ruling S1 = B + C: shortlisted and meeting_requested kept, under_review moves to submitted only on resubmission, awarded and declined refuse vendor updates, a vendor never sets an agency status. Vendor inserts are draft or submitted with nothing agency-owned. Delivery reviews, ruling (b): 114's WITH CHECK plus a bid of the same lead organization and the partnership's vendor, and an assignment on the same project and partnership. One ALTER POLICY; 161 policies unchanged. LG121 pre-flight (fail-closed). Down file drops the guard and restores 114's check. Code (`lib/vendor-bid-status.ts` in the vendor and guest routes; the autosave sends no status) ships first and works on either side. |
| 122 | **applied 2026-12-22, first of the day's four** (pre-apply test 123 of 123; policies 161 to 158; `COMMIT;` at line 1414) | Vendor write guards, pass 2 (`docs/122-vendor-write-guards-report.md`). Eight BEFORE INSERT OR UPDATE guards: `project_assignments`, `project_documents`, `project_messages`, `assignment_agreements`, `onboarding_packages`, `partner_status_updates`, `partner_rfp_response_versions`, `partner_access_requests`. A vendor may only accept or decline its own invitation, so it cannot award itself. Three policies dropped ("Uploaders can update their documents", "Senders can update their messages", "Org admins add members"), four altered. The down file refuses while 126 is applied, and unless there are exactly 158 public policies. |
| 123 | **applied 2026-12-22, third, after 122 and 126** (pre-apply test 81 of 81; policies 157 to 160; `COMMIT;` at line 858) | **The actuals feeder, phase 1, agency only** (`docs/actuals-feeder-p1-report.md`). `source_documents.kind` ('file', 'manual'; ruling 7; `blob_path` NULL only for manual; the UI run's `budget/<projectId>/manual/` placeholders become manual); `source_documents_feeder_guard` (new files only at `budget/<orgId>/<projectId>/<documentId>/<sha256>.<ext>`, ruling 8; `kind` and `blob_path` immutable). `ledger_entries.review_state` ('needs_review', 'accepted' default, 'rejected' always voided), `reviewed_at`, `reviewed_by`, `suspected_duplicate_of`, `refund_of` (ruling 6: negative, same project, never over the original, never of a refund or a voided entry); `ledger_entries_feeder_guard` (confidence below 0.7 is filed for review whatever was sent; only a person of the paid lead agency moves an entry out of review; nothing moves back; the model's confidence and reasoning are immutable). `budget_document_ingests` (ruling 1 states incl. 'partial'; fixed error codes; SHA-256 unique per project; RLS: three policies through `current_user_entitled_lead_org_ids()`; no vendor, DELETE or anon access) with `budget_document_ingests_guard`; `budget_feeder_register_document()` (invoker, pinned, authenticated only). LG123 pre-flight (121 applied, 104's tables, policies and triggers exact; does not pin the policy count). Adds three policies; no existing policy or grant changes. Down file refuses while feeder data exists unless `ligament.allow_drop_feeder = 'on'`. |
| 124 | **applied to production 2026-12-22** (owner's record; pre-apply test has 93 assertions, none inconclusive by design; `COMMIT;` at line 638) | **The vendor write rules 122 left out** (`docs/124-vendor-write-rules-report.md`). `milestone_events_write_guard()` (BEFORE INSERT): a vendor's feed entry carries the default date and its own name, is about its own RFP, bid, awarded project or partnership, and its payload is rebuilt from that row; accepted and declined invitations are allowed for the vendor's own partnership only (ruling 31). `invitation_requests_write_guard()` (BEFORE INSERT OR UPDATE): a request is pending and never changed by a signed-in user. Four policies dropped (two email-keyed ones on `invitation_requests`, two vendor ones on `agency_partner_invitations`), four altered (agency feed entries, vouches, payment milestones, onboarding deployments). Policy count goes down by four: 160 -> 156 without 125, 167 -> 163 with it; the total is captured, not pinned. Refuses without 122 and 126 (LG124, fail-closed) and while `supabase/sql-checks/124-drift.sql` counts any row. Deploy the code first. Run 124's down file before 126's: the guard calls `vendor_awarded_projects()`. |
| 125 | **applied to production 2026-12-22** (owner's record; authored 2026-11-06, corrected 2026-12-22; pre-apply test has 58 assertions, 3 inconclusive by design: X8, X9, X10; `COMMIT;` at line 418) | **Vendor expertise** (`docs/vendor-expertise-report.md`; browser script `docs/test-script-vendor-expertise.md`). `vendor_expertise_tags`, one private list per lead agency, unique on the normalized label, and `vendor_expertise_assignments`, several tags per `partnerships` row. `vendor_expertise_normalize(text)` (the same rule as `lib/vendor-expertise.ts`) and `vendor_expertise_merge(uuid, uuid)`, both SECURITY INVOKER, no anon EXECUTE. Row level security through `current_user_entitled_lead_org_ids()`: any member of the paid lead agency reads and adds tags and puts them on or takes them off a vendor; only owners and admins rename, merge or delete one; no vendor or anon access. A tag in use cannot be deleted, only merged. Adds seven policies: 160 -> 167 (the file's comments say 161 -> 168, written before 126; its check only requires seven more). LG125 pre-flight. The code works before and after 125: until then the Expertise row and controls are hidden. |
| 126 | **applied 2026-12-22, second, after 122** (pre-apply test 65 of 65; policies 158 to 157; `COMMIT;` at line 447) | Vendors no longer read `projects` (`docs/126-project-vendor-visibility-report.md`). Drops `projects_partner_select_assigned` (079), which showed a vendor the whole row, `budget_range` included, from any assignment in any status. Adds `vendor_awarded_projects(uuid[])` (SECURITY DEFINER, authenticated only): eight vendor-safe keys, for work awarded (or completed after an award) by the organization that owns the project; the partnership status is not read. **Relies on 122's guards and refuses without them** (LG126, fail-closed): it adds no assignment guard of its own, and it re-creates 122's `partner_status_updates_write_guard()` with one changed lookup, because a vendor can no longer read the project row. Policy count goes down by one. The down file REOPENS THE LEAK. Code: `lib/server/vendor-projects.ts`. |
| 127 | **applied 2026-12-22, fourth, after 123** (pre-apply test 41 of 41; 160 policies, unchanged; `COMMIT;` at line 266) | A document with visibility `all_partners` is read only by an awarded vendor (`docs/budget-followups-report.md`, section D). One ALTER POLICY on `project_documents` "Partners can view documents for their assignments": the `all_partners` half asks 126's `vendor_awarded_projects()`; the `assignment` half is 122's, unchanged. Policy count unchanged. Refuses without 126 and without 122's `project_assignments_write_guard` and document guard (LG127, fail-closed). Run 127's down file before 126's. The down file REOPENS THE READ. No code has to ship first. |
| 128 | **applied to production and staging 2026-12-23** (164 public policies after it; pre-apply test has 97 assertions, none inconclusive by design; `COMMIT;` at line 588) | **The owner's five decisions** (`docs/128-owner-decisions-report.md`). `payment_milestone_receipts` (one row per confirmed milestone, one SELECT policy, no client writes) and `set_payment_received(uuid, boolean)` (SECURITY DEFINER, authenticated only): a vendor confirms a payment on work awarded to it, and the agency's record is never touched. `partner_status_updates.agency_set_by` and one INSERT policy: the paid lead agency may set a status, always marked `[Agency override]`; 126's guard is re-created with that branch. `contact_submissions.message` (5,000) and `company_name` (200); its public INSERT policy is dropped and anon and authenticated lose their write grants. `projects_status_check` accepts `cancelled`. Policies 163 -> 164 (two added, one dropped). LG128 pre-flight, fail-closed. **The code goes first and works before and after it.** The down file refuses while confirmations, contact messages, cancelled projects or agency statuses exist, unless told to discard them. |
| 129 | **APPLIED** to production and staging, 2026-12-24 at the latest (the owner's word for production; the scenario tool reads it on staging) (pre-apply test has 142 assertions, none inconclusive by design; `COMMIT;` at line 1119) | **Vendor invoices** (`docs/129-vendor-invoices-report.md`). `vendor_invoices` (the vendor's claim and its state; two SELECT policies, no direct writes) and `vendor_invoice_readings` (what the agency's AI read; agency only, three policies). Four SECURITY DEFINER functions, authenticated only: `submit_vendor_invoice()`, `withdraw_vendor_invoice()`, `accept_vendor_invoice()`, `return_vendor_invoice()`. Accepting makes exactly one accepted ledger entry and moves a pending milestone to invoiced, in one transaction; nothing a vendor sends is in the ledger before that. Awarded work can be invoiced whatever became of the partnership or the project. 103's `source_documents_guard()` and 124's `milestone_events_write_guard()` gain a branch; a new trigger on `ledger_entries` keeps every other path from counting a vendor's file. Three notification types, four feed types. Policies 164 -> 169. LG129 pre-flight, fail-closed. **The code goes first and works before and after it.** The down file refuses while invoices exist, unless told to discard them. |
| 130 | **APPLIED** to production and staging (the owner's word, 2026-12-24) | The urgent fixes: partnership and storage rules (`130_partnership_and_storage_rules.sql`; its header is the record). 169 public policies after it. |
| 131 | **NOT APPLIED** (written 2026-12-24; pre-apply test has 108 assertions, none inconclusive; on a database without the photo bucket one is not needed; `COMMIT;` at line 1101) | **Confidentiality** (`docs/131-confidentiality-report.md`). Legal details move to `organization_legal_details` (own members; a counterpart only while ACTIVE); private profile columns close and are read through `my_profile()` and `profile_commercial_terms()`; the notes on payments and assignments move to two agency-only tables; a confirmed payment keeps its amount and cannot change; `money_history` and `file_opens` (append-only); AI calls and invitations are counted by the server only (`usage_tracking` is read-only for customers); unpaid agencies cannot write projects, clients, library documents or guest links; 19 crossed references closed; the photo bucket takes four image types up to 5 MB; a person with a verified second factor who has not entered the code reads nothing; contact messages can be marked as handled. Permissive policies 169 -> 181, plus one restrictive policy on each of 68 tables. LG131 pre-flight, fail-closed. **The code goes first and works before and after it.** The down file refuses while history would be lost. |

**Nulled legacy columns (106, 108, 110, 112) are deliberately empty.** Do not repopulate them and
do not drop them until a quiet period has passed; the 42P01/PGRST205 fallback code is removed in
the same change as the drop. Pre-apply tests for 109-112 each reported 0 FAIL; the only
INCONCLUSIVE rows were the NO SUBJECT cross-agency checks (A6, B1, B2), accepted on the 105
precedent because m a r k a n t is the only lead organization with members.


> **Numbering:** 078 is the signup trigger fix. 079 is Organizations M1 (applied). **2026-12-23: every migration from 071 to 128 is applied to production except 073 and 101, which must never be. 122 to 127 were all applied on 2026-12-22: 122, 126, 123 and 127 first (160 public policies after them), then 124 and 125 (their order is not recorded here). 124 takes four policies away and 125 adds seven, which makes 163. 128 was applied to production and staging on 2026-12-23, which makes 164. 129 is applied too (2026-12-24). 130 (`130_partnership_and_storage_rules.sql`) is applied too. 131 (`131_confidentiality.sql`) is written and not applied. The next free number is 132.** The ambient capture design also says 124; it needs 132 or later.
>
> **AFTER 131, A NEW TABLE OR PROFILE COLUMN IS CLOSED UNTIL A MIGRATION OPENS IT.** A new `profiles` column needs `GRANT SELECT (column)` to `authenticated` when others may read it, or a place in `my_profile()` when only the person may. A new table needs the policy "Second sign-in step when set up". Run `node scripts/isolation/run.mjs`: it fails on any difference in who may do what, and `--write` records a change that was meant. The agency-owned RFP record holds 118 to 120 (`docs/rfp-source-of-truth-design.md`).
> Older notes that reserve 078 for M1 are superseded - see `docs/schema-truth.md` section 2.
>
> **THE PER-ACCOUNT ROLE BACKFILL IS RETIRED. 2026-08-20. It has no members.**
> 078's header measured 15 accounts on 2026-08-17, 7 of which chose `partner` at signup and
> carried `role='agency'`, and wrote per-account `UPDATE` statements for them into
> `docs/m1-prework-report.md` Item 1. Live query D4 on 2026-08-20 returns **18 accounts, every
> one of them with `profiles.role` matching its signup choice, zero mismatches.** There is
> nothing left to correct, and the statements in that report must not be run - re-read the
> live data first if this is ever reopened. The forward defect was already closed at the
> trigger by 079 PHASE 12; the stale comment in `app/auth/callback/route.ts` that described
> 056 as current was corrected in the same pass.
>
> **The log above now has one row per migration from 071 through 127 (2026-12-22).** 001-070 rows are unchanged from earlier passes.
>
> **105 and 106: APPLIED, catalog-verified 2026-10-09.** (Authored 2026-10-08 on `fix/105-notes-column-revoke`; text below is the pre-apply note, kept as history.) 105
> creates `partnership_private_notes` (agency-only, no vendor policy, `anon` revoked by name) and
> backfills it from `partnerships.partnership_notes`. 106 nulls the legacy column (it does NOT drop
> it). **A vendor can still read the lead agency's private notes until 106 runs.** Code ships
> first; apply 105, deploy-and-watch, then 106. See `docs/105-notes-split-report.md`. Files:
> `105_partnership_private_notes{,_down}.sql`, `106_partnership_notes_null{,_down}.sql`, and
> `105_preapply_test.sql` / `106_preapply_test.sql`.

> **107 and 108: APPLIED, catalog-verified 2026-10-09.** (Authored 2026-10-08 on `fix/107-reliability-split`; text below is the pre-apply note, kept as history.) 107 creates
> `public.partnership_private_reliability` (agency-only; the AI reliability summary and its timestamp,
> one row, moved together) and backfills it from `partnerships.reliability_summary` and
> `reliability_summary_generated_at`. 108 nulls both legacy columns (it does NOT drop them), behind a
> drift guard that accepts a table row newer than the legacy value. **A vendor can still read the
> summary through PostgREST until 108 runs;** the browser payload is stripped by the code on deploy.
> Code ships first; apply 107, deploy-and-watch, then 108. No vendor screen renders the summary (073
> ruled it agency-only). See `docs/107-reliability-split-report.md` and `docs/grant-posture-findings.md`.
> Files: `107_partnership_private_reliability{,_down}.sql`, `108_partnership_reliability_null{,_down}.sql`,
> `107_preapply_test.sql`, `108_preapply_test.sql`.

> **109-112: APPLIED, catalog-verified 2026-10-09.** (Authored the same day on `fix/109-112-scoring-and-reviews-split`; text below is the pre-apply note, kept as history.) Two
> independent pairs, same pattern as 107/108. 109 creates `public.partner_rfp_response_private` (agency-only:
> `composite_score`, `ai_summary_short`, `ai_summary_detailed`, `ai_summary_generated_at`; keyed on `lead_org_id`,
> set from the parent by a guard trigger); 110 nulls those four on `partner_rfp_responses` and adds a guard
> refusing any non-null write (it also closes a vendor WRITE path: "Partners update own RFP responses" has no
> column limit). 111 creates `public.delivery_review_private` (`on_time_notes`, `on_budget_notes`,
> `client_feedback`, `ai_delta_summary`, `would_work_again`, `budget_variance_pct`; keyed on `org_id`, which is
> delivery_reviews' agency key, not `lead_org_id`); 112 nulls and guards them. **111 supersedes the never-applied
> 073 for column privacy; 073 must never be applied.** Code ships first (vendor and guest routes stop returning
> whole rows on deploy). See `docs/109-112-split-report.md`. Files: `109_partner_rfp_response_private{,_down}.sql`,
> `110_partner_rfp_response_private_null{,_down}.sql`, `111_delivery_review_private{,_down}.sql`,
> `112_delivery_review_private_null{,_down}.sql`, and `109`-`112_preapply_test.sql`.

**When applying a new migration:**
1. Create the SQL file at supabase/migrations/[number]_[description].sql
2. Run it manually in Supabase SQL Editor
3. Confirm "Success. No rows returned"
4. Update this file with the new migration number and description
5. Deploy code after migration is confirmed

**Email import (Gmail, Phase 1) env vars** - required in Vercel (Production + Preview) before this feature works, in addition to applying migration 062:
- `GOOGLE_EMAIL_CLIENT_ID` / `GOOGLE_EMAIL_CLIENT_SECRET` - Google Cloud OAuth client credentials, redirect URI `{siteBaseUrl}/api/auth/google-email/callback`, scope `gmail.readonly`.
- `TOKEN_ENCRYPTION_KEY` - 32-byte hex string (64 hex chars, e.g. `openssl rand -hex 32`) used by `lib/token-encryption.ts` to encrypt/decrypt stored OAuth tokens. No plaintext fallback - encryption throws if this is missing or the wrong length.

---

## Critical Architecture Constraints

### 1. Middleware excludes all API routes from session refresh
The middleware matcher excludes `api/` routes:
```
'/((?!_next/static|_next/image|favicon.ico|api/|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)'
```
**Impact:** Any new API route using `createClient()` from `@/lib/supabase/server` cannot read the session cookie. Returns auth errors or empty data silently.

**BEFORE creating any new API route, ask:** can this be done with the browser Supabase client from the component instead?

**Solutions in order of preference:**
1. **Browser Supabase client** (best) - use directly from the component:
```typescript
const { createClient } = await import('@/lib/supabase/client')
const supabase = createClient()
const { data, error } = await supabase.from('table').select('*')
```
2. **Fetch from existing working routes** and filter client-side
3. **Avoid creating new server API routes** for simple CRUD

**Working API routes** (use as reference): `/api/projects`, `/api/partnerships`, `/api/agency/active-engagements`

### 2. Vercel Blob store is private-only
The connected blob store (`v0-prototype-build-brief-blob`) is private-only. Cannot upload public blobs.

**Rule:** Use **Supabase Storage** for all user-facing images. Use **Vercel Blob** only for private documents (NDAs, MSAs, contracts).

**Supabase Storage setup (created April 29):**
- Bucket: `avatars` - public bucket
- RLS policies: users can upload/update/delete their own files at `{user_id}/{filename}`
- Avatar/logo uploads route to this bucket when `folder` is `avatars`, `logos`, `agency-logos`, or `partner-logos`

### 3. AI routes use @ai-sdk/anthropic directly (NOT Vercel AI Gateway)
All AI routes use `@ai-sdk/anthropic` with `ANTHROPIC_API_KEY` env var. Do NOT use the Vercel AI Gateway string format (`"anthropic/claude-sonnet-4-20250514"`) - it requires Vercel paid credits and will 500.

**Correct pattern:**
```typescript
import { anthropic } from "@ai-sdk/anthropic"
// then:
model: anthropic("claude-sonnet-4-20250514")
```

**AI routes:** `app/api/ai/master-brief/route.ts`, `app/api/ai/rfp-output-template/route.ts`, `app/api/ai/route.ts`

**Anthropic API key:** `ANTHROPIC_API_KEY` is set in Vercel env vars (Production + Preview). The Anthropic account must have credits - Claude.ai subscription does NOT cover API usage.

### 4. partner_rfp_inbox.scope_item_id is text NOT NULL, rfp_magic_tokens.scope_item_id is a nullable uuid

The two RFP flows disagree about what a scope item id is, and the column types encode that
disagreement:

- `partner_rfp_inbox.scope_item_id` is **text, NOT NULL**. It holds an opaque client-side id
  minted by the agency UI (`Date.now().toString()`, or a hand-authored `"SI-03"` / `"04"`).
  `app/api/agency/broadcast-rfp/route.ts` rejects a broadcast item that has no id.
- `rfp_magic_tokens.scope_item_id` is **uuid, nullable**, and
  `app/api/agency/rfp/magic-link/route.ts` deliberately writes null whenever the incoming id is
  not a valid uuid, which is always, because the agency UI does not mint uuids.

Anything copying a magic token into an inbox row must therefore synthesize a non-null text id
rather than pass the token's null through. `lib/magic-token-attach.ts` uses `magic:<token>`,
which is stable per invitation and cannot collide with a broadcast-flow id. Getting this wrong
fails as Postgres 23502 `not_null_violation` at insert time, and every caller of that helper
only logs a failed attach, so the symptom is a silently empty vendor portal rather than an
error anywhere a user or an agency can see it.

There is **no** unique constraint on `partner_rfp_inbox (agency_id, project_id,
recipient_email)`. Many rows per project per recipient is the normal shape, one per scope item.

### 5. One magic-link invitation means one partner_rfp_inbox row, enforced by convergence

Nothing in the schema stops two rows being created for the same magic token, and
`/api/partner/rfps` and `/api/partner/rfps/bids` are fetched **in parallel** by
`app/partner/rfps/page.tsx`, both running the same attach. A check-then-insert therefore
duplicates under a race: partner71's awarded bid was listed twice, from two rows created 11ms
apart carrying identical dedupe keys.

`lib/magic-token-attach.ts` holds the invariant instead of the database:

- The invitation is identified by two keys, `master_rfp_json._magic_token` and the derived
  `scope_item_id` (`magic:<token>`). A row may carry either.
- Every call re-scans and collapses whatever it finds, **including immediately after its own
  insert**, so the loser of a race is cleaned up by the winner of it.
- The surviving row is the first in `(created_at, id)` order, not the richest row. That order
  is computed from immutable columns, so two concurrent callers always agree; picking "the
  richest" instead lets them disagree and delete each other's pick. Richness is preserved by
  merging linkage onto the survivor and repointing `partner_rfp_responses.inbox_item_id`, the
  only foreign key into this table, before anything is deleted.

Recommended hardening, not applied (no migration this pass): a partial unique index,
`CREATE UNIQUE INDEX ON partner_rfp_inbox (agency_id, scope_item_id) WHERE scope_item_id LIKE
'magic:%'`, would let Postgres enforce this outright. The attach already treats a 23505 as
"someone else created it" rather than as a failure, so adding it needs no code change.

### 6. Received date on an attached invitation comes from the token, not the attach

`/partner/rfps` renders `partner_rfp_inbox.created_at` as "Received". A retroactive attach runs
whenever the vendor next loads their portal, which may be days after the agency sent the
invitation, so the row's `created_at` is written from `rfp_magic_tokens.created_at` rather than
left to `now()`. That value survives a resend: the magic-link route upserts on
`(agency_id, project_id, vendor_email)` and never touches `created_at`.

### 7. Cursor/Claude.ai markdown link corruption
Claude.ai renders property access as markdown links in code blocks. When pasted into Cursor, these sometimes get written to files literally.

**Detection - run after every Cursor file write (Mac Terminal):**
```bash
grep -c "http://" "path/to/file.ts"
```
If result > 0, file may be corrupted. Verify with:
```bash
sed -n 'LINE_NUMBERp' "path/to/file.ts" | xxd
```
If hex shows plain ASCII the file is clean - Claude.ai is just rendering it visually as a link.

**Fix if actually corrupted (Mac Terminal):**
```bash
sed -i '' 's/\[user\.id\](http:\/\/user\.id)/user.id/g; s/\[params\.id\](http:\/\/params\.id)/params.id/g; s/\[e\.target\](http:\/\/e\.target)/e.target/g; s/\[form\.company\](http:\/\/form\.company)_/form.company_/g' "path/to/file.ts"
```

**Broad sweep before committing:**
```bash
grep -rl "\](http://" app/ --include="*.ts" --include="*.tsx"
```

---

## Diagnose Before Building - Required Checklist

Before writing any fix:
1. **Check middleware.ts** - does the route need session? Will middleware block it?
2. **Check DB directly** in Supabase SQL Editor - is the data actually there?
3. **Check `xxd`** on suspicious files - is corruption real or just display?
4. **Check existing working routes** - can we reuse instead of creating new?
5. **Check browser DevTools Network tab** - what status code and response body is the failing request returning?
6. **Check Vercel logs** - what is the actual server-side error message?

---

## Architecture Rules (never break)

- Never use `dark:*` Tailwind variants
- All emails via `buildBrandedEmailHtml()` + `siteBaseUrl()`, wrapped in try/catch
- API routes: auth check - role check - never trust client payload
- Migrations: SQL file - Supabase SQL Editor - confirm - deploy code
- pnpm only. Deploy: git push only.
- `npx tsc --noEmit` must pass (exit code 0) before every commit
- No em dashes anywhere in user-facing copy (one exception: "Founding Member Annual Pricing - Available Until July 1, 2026" uses em dash as design element - do not change)
- All platform copy: professional, direct, warm - not corporate, not casual

---

## UI / Component Rules

- **Never** show "no project selected" state while `isLoadingProjects` is true
- **Never** show empty/error states during hydration - wait for loading to complete
- All buttons and interactive elements must have legible text - no text-foreground-muted, text-gray-400 or lighter on interactive elements
- Use `formatDateTime()` from `lib/utils.ts` for all date+time display - format: "Apr 23, 2026 at 2:37 PM"
- Use `formatDate()` for date-only display - format: "Apr 23, 2026"
- Deduplication by ID must be applied to projects array at both context level and render level
- Use IIFE deduplication pattern:
```typescript
const displayedItems = useMemo(() => {
  const seen = new Set()
  return items.filter(item => {
    if (seen.has(item.id)) return false
    seen.add(item.id)
    return true
  })
}, [items, filter, otherDependencies])
// Always render displayedItems, never the raw items array
```

### Modal Background Pattern
Partner discover page (`/partner/discover`) uses light theme. All modals must use solid white:
```jsx
<div className="w-full max-w-2xl bg-white rounded-2xl p-6 shadow-2xl" onClick={e => e.stopPropagation()}>
```
Agency portal modals use dark theme:
```jsx
<div className="w-full max-w-2xl bg-card border border-border rounded-xl p-6" onClick={e => e.stopPropagation()}>
```
**Never use `GlassCard` for modals** - it is transparent and unreadable over blurred backgrounds.

### Auth / Middleware
- `middleware.ts` must preserve query params (especially `invite`, `email`, `nda`, `next`) when redirecting unauthenticated users
- New public routes (no auth required) must be added to the public paths list in `middleware.ts`
- `app/auth/callback/route.ts` must preserve invite params through the OAuth callback

---

## Profile Data Model

| Field | Table | Purpose | Required |
|-------|-------|---------|----------|
| `avatar_url` | profiles | Individual user photo | No |
| `company_logo_url` | profiles | Company/agency logo | No |
| `company_linkedin_url` | profiles | Company LinkedIn - collected at signup | Yes (signup) |
| `personal_linkedin_url` | profiles | Individual LinkedIn | No |
| `company_name` | profiles | Company name | Yes |
| `company_website` | profiles | Company website | No |
| `role` | profiles | `agency` or `partner` | Yes |
| `active_role` | profiles | Current portal role (migration 047) | Yes |
| `is_paid` | profiles | Subscription active | - |
| `is_admin` | profiles | Admin access | - |

**Sidebar display logic:** `avatar_url` shown first, falls back to `company_logo_url`, falls back to initials. Applied in both `agency-layout.tsx` and `partner-layout.tsx`.

---

## Key File Reference Map

### Email
| File | Purpose |
|------|---------|
| `lib/email.ts` | `sendTransactionalEmail()`, `buildBrandedEmailHtml()`, `siteBaseUrl()` |
| `lib/bid-status.ts` | Status label mapping for agency and partner views |

### Auth & Access
| File | Purpose |
|------|---------|
| `middleware.ts` | Route protection, public path list, query param preservation - excludes api/ from matcher |
| `app/auth/sign-up/page.tsx` | Signup - company_linkedin_url required field added Apr 29 |
| `app/auth/login/page.tsx` | Login - handles invite context params |
| `app/auth/callback/route.ts` | OAuth callback - syncs company_linkedin_url, preserves redirect and invite params |
| `lib/partner-inbox-access.ts` | `partnerCanAccessPartnerRfpInbox()` - RFP access control including NDA gate |
| `lib/supabase/server.ts` | Server Supabase client - session broken in new API routes due to middleware |
| `lib/supabase/client.ts` | Browser Supabase client - use this for new features |

### Project Context
| File | Purpose |
|------|---------|
| `contexts/selected-project-context.tsx` | Single source of truth for selected project - auto-selects on first login, deduplicates, race-safe |
| `components/agency-layout.tsx` | Agency sidebar - project switcher, avatar with logo fallback |
| `lib/agency-workflow-steps.ts` | The six lead agency workflow steps, in order. The agency sidebar and the "NN / 06" page headers read it; never write a step number by hand (test: `agency-workflow-steps.test.ts`) |
| `components/partner-layout.tsx` | Partner sidebar - same avatar pattern |
| `components/selected-project-header.tsx` | Project header - respects isLoadingProjects |
| `components/swr-provider.tsx` | SWR global config |

### Project Detail
| File | Purpose |
|------|---------|
| `app/agency/dashboard/page.tsx` | Project dashboard - reads budget_range for display |
| `app/agency/projects/[id]/page.tsx` | Project detail - uses browser Supabase client directly |
| `app/api/projects/route.ts` | Projects list - working session auth, use as reference |
| `app/api/projects/[id]/route.ts` | Single project CRUD - session broken, not used by frontend |
| `lib/project-mapper.ts` | Maps DB project rows to UI MasterProject type |

### RFP & Bid Flow
| File | Purpose |
|------|---------|
| `app/agency/page.tsx` | RFP Broadcast (step 03 of 06) - has draft persistence |
| `app/api/agency/broadcast-rfp/route.ts` | RFP broadcast - handles existing partners and manual recipients |
| `app/api/agency/rfp-responses/[id]/route.ts` | Bid management - award, decline, feedback, status transitions |
| `app/api/partner/rfps/route.ts` | Partner RFP inbox list |
| `app/api/partner/rfps/[id]/route.ts` | Partner RFP detail - marks viewed_at on first open |
| `app/api/partner/rfps/[id]/intent/route.ts` | Partner bid intent signal (will_respond, has_questions, requesting_call) |
| `app/api/partner/rfps/claim/route.ts` | Invite token claim after signup/login |
| `app/api/partner/rfps/[id]/nda-notify/route.ts` | Partner notifies agency of NDA signing |
| `components/agency-broadcast-responses.tsx` | Agency bid review UI |
| `app/partner/rfps/page.tsx` | Partner RFP inbox list UI |
| `app/partner/rfps/[id]/page.tsx` | Partner RFP detail UI - NDA gate, intent signal, bid form |

### AI Routes
| File | Purpose |
|------|---------|
| `app/api/ai/master-brief/route.ts` | Generates structured master RFP from uploaded brief |
| `app/api/ai/rfp-output-template/route.ts` | Generates RFP output template |
| `app/api/ai/route.ts` | General AI chat/completion route |

All use `anthropic("claude-sonnet-4-20250514")` from `@ai-sdk/anthropic`. Requires `ANTHROPIC_API_KEY` in Vercel env vars with active Anthropic credits.

### Onboarding
| File | Purpose |
|------|---------|
| `app/api/projects/[id]/onboarding-packages/route.ts` | Active onboarding flow (Stage03OnboardingWorkflow) |
| `app/api/projects/[id]/onboarding/deploy/route.ts` | Dormant onboarding flow (Stage03OnboardingProduction - not mounted) |
| `components/stage-03-onboarding-workflow.tsx` | Active onboarding component |
| `components/stage-03-onboarding-production.tsx` | Dormant - predecessor to workflow, not in production use |

### Vendor invoices (migration 129, applied)
- Rules and wording: `lib/invoices/`. Reads and writes, emails, notifications and feed: `lib/server/invoices/`
- Vendor routes: `app/api/partner/invoices/`. Agency routes: `app/api/agency/budget/projects/[projectId]/invoices/`
- Screens: `components/invoices/vendor-invoices-panel.tsx`, `components/budgeting/vendor-invoices.tsx`

### Owner decisions of 2026-12-22 (migration 128, applied 2026-12-23)
- Payment received: `app/api/partner/payments/[milestoneId]/receipt/route.ts`, `lib/server/payment-receipts.ts`, `lib/payment-receipt.ts`
- Status set by the agency: `app/api/agency/projects/[projectId]/status-updates/route.ts` (POST), `lib/agency-status-override.ts`
- Former vendor invited again: `lib/pool-invite.ts` decides, `lib/server/reinvite-vendor.ts` does it
- Cancelled projects: `lib/project-status.ts`, `projectIsActive()` in `lib/project-liveness.ts`
- Code that must also run without 128 tells the two apart with `lib/server/db-missing.ts`

### Partner Pool & Marketplace
| File | Purpose |
|------|---------|
| `app/agency/pool/[id]/page.tsx` | Partner profile + notes log |
| `app/agency/pool/marketplace/page.tsx` | Agency marketplace - View Profile modal added Apr 29 |
| `app/partner/discover/page.tsx` | Partner discover - View Profile modal added Apr 29 |
| `app/api/marketplace/discoverable/route.ts` | Public profile data for both marketplace pages |

### Vendor expertise (agency only; migration 125, applied 2026-12-22)
| File | Purpose |
|------|---------|
| `lib/vendor-expertise.ts` | Pure rules: the duplicate key, close matches, the filter rule (test: `vendor-expertise.test.ts`) |
| `lib/vendor-expertise-client.ts` | Every read and write, on the caller's own browser session (test: `vendor-expertise-client.test.ts`) |
| `components/vendor-expertise.tsx` | Chips, picker, edit dialog, and the rename, merge and delete dialog for owners and admins |
| `app/agency/pool/page.tsx` | The Expertise filter, which narrows Active, Invited and Discovered, and the button on every card |
| `app/agency/pool/[partnerId]/page.tsx` | The private Expertise section below Capabilities & Bio (`VendorProfileExpertise`) |

### Budget actuals feeder (phase 1, agency only; migration 123)
| File | Purpose |
|------|---------|
| `lib/budget/feeder/` | Pure rules: upload allow-list by content, extraction schema and parsing, review and ingest rules, dedupe, refunds, ruling 8 path, signed view link, stopped reads (tests: `extraction.test.ts`, `rules.test.ts`, run with `npx -y tsx`) |
| `lib/server/budget/feeder.ts` | Feeder DB access on the session client only (register, claim, finish, insert, review actions) |
| `lib/server/budget/pdf-pages.ts` | Counts a PDF's pages with a parser before the model is called (test: `pdf-pages.test.ts`) |
| `lib/budget/open-tab.ts` | Opens an uploaded file in a tab from the click (test: `open-tab.test.ts`) |
| `lib/server/budget/feeder-extract.ts` | The one model call: no tools, structured output, the file as a part |
| `app/api/agency/budget/projects/[projectId]/feeder/**` | Status, upload, extract, signed link, file view |
| `app/api/agency/budget/projects/[projectId]/ledger/[entryId]/review/route.ts` | Accept, re-categorise, reject, keep both, link refund |
| `components/budgeting/feeder-panel.tsx`, `ledger-tab.tsx` | Upload panel; review queue and "Actual X, including Y pending review" |

### Settings & Profile
| File | Purpose |
|------|---------|
| `app/agency/settings/profile/page.tsx` | Company profile - logo, LinkedIn |
| `app/agency/settings/user/page.tsx` | User profile - photo, personal LinkedIn |
| `app/partner/profile/page.tsx` | Partner company profile - LinkedIn |
| `app/partner/settings/user/page.tsx` | Partner user profile - personal LinkedIn |
| `app/api/upload/route.ts` | File upload - images to Supabase Storage, docs to Vercel Blob |

### Pricing
| File | Purpose |
|------|---------|
| `app/pricing/page.tsx` | 3-tier pricing: Starter ($150/mo or $1,500/yr), Professional ($400/mo or $4,000/yr, featured), Enterprise (custom). Monthly/annual toggle defaults to annual. Collapsed feature-comparison table and pricing FAQ below the cards. |

---

## Pricing Tiers (current)

| Tier | Price | Projects | AI analyses/mo | Seats | Partner pool | Features |
|------|-------|----------|-----------------|-------|---------------|----------|
| Starter | $150/mo or $1,500/yr (save $300) | 5 | 50 | Unlimited | Unlimited | Full AI suite, business criteria tracking, Lightning RFP Magic Links, delivery performance reviews, email support |
| Professional | $400/mo or $4,000/yr (save $800) | 20 | 250 | Unlimited | Unlimited | Everything in Starter + Gmail/Outlook email import, priority support |
| Enterprise | Custom | Unlimited | Unlimited | Unlimited | Unlimited | Everything in Professional + white-label infrastructure, API access, dedicated success manager, custom integrations |

Professional is the featured/highlighted tier. Partner agencies always access the platform for free (no tier applies to them).

---

## Manual Recipient Flow - State Machine

When a lead agency manually enters an email address in the RFP broadcast:

| State | Condition | Email Sent | CTA Destination |
|-------|-----------|------------|----------------|
| A - New user, no NDA | Not in profiles, requireNda false | Invite to create account & view RFP | /auth/sign-up?invite=[token]&email=...&scope=...&agency=... |
| A - New user, NDA required | Not in profiles, requireNda true | Invite to create account & sign NDA | /auth/sign-up?invite=[token]&...&nda=required |
| B - Existing user, NDA not signed | In profiles, nda_gate_enforced true, nda_confirmed_at null | NDA required notice | /partner/rfps?invite=[token]&nda=required |
| C - Existing user, no NDA or NDA signed | In profiles, no NDA gate or already confirmed | Standard RFP notification | /partner/rfps |

**After signup:** claim route at `/api/partner/rfps/claim` links the invite token to the new user's partner_id.
**After NDA signed:** partner notifies agency via `/api/partner/rfps/[id]/nda-notify`. Agency confirms in pool page. Partner receives access confirmation email.

---

## Notification Email Triggers (complete map)

| Trigger | Recipient | Subject pattern | Route |
|---------|-----------|-----------------|-------|
| RFP broadcast (existing partner, no NDA) | Partner | "New RFP from [Agency]: [Scope]" | broadcast-rfp |
| RFP broadcast (existing partner, NDA required) | Partner | "[Agency] shared a confidential RFP" | broadcast-rfp |
| RFP broadcast (manual, new user) | Manual email | "[Agency] invited you to respond to an RFP" | broadcast-rfp |
| RFP broadcast (manual, existing user, NDA) | Manual email | "[Agency] requires an NDA to share this RFP" | broadcast-rfp |
| Partnership invitation (new) | Partner | "[Agency] has invited you to join their partner network" | partnerships POST |
| Partnership invitation (re-invite: ended, or removed by the agency) | Partner | "[Agency] has re-invited you to their vendor network on Ligament" | partnerships POST and pool/add-partner, both through `lib/server/reinvite-vendor.ts`. The bulk imports never send it |
| Partnership accepted | Agency | "[Partner] accepted your partnership invitation" | partnerships PATCH |
| Bid submitted | Agency | "[Partner] submitted a bid on [Scope]" | rfp-responses |
| Bid revised | Agency | "[Partner] updated their bid on [Scope]" | partner/rfps/[id]/response |
| Bid feedback left | Partner | "Feedback received on your bid for [Scope]" | rfp-responses PATCH |
| Bid declined by agency | Partner | "Update on your bid for [Scope]" | rfp-responses PATCH |
| Bid awarded | Partner | "You've been awarded [Scope] - [Project]" | rfp-responses PATCH |
| Work awarded to somebody else | Every vendor who never opened the same request, once | "Update on [Scope] from [Agency]" | rfp-responses PATCH, `lib/server/unopened-requests.ts` |
| Onboarding package sent | Partner | "Your onboarding package is ready - [Project]" | onboarding-packages |
| Partner status update submitted | Agency | "[Partner] submitted a status update on [Project]" | partner status-update |
| Agency resolves status update | Partner | "Your status update on [Project] has been reviewed" | agency status-updates PATCH. Not sent for a status the agency set itself |
| New project message | Other party | "New message on [Project]" | projects/[id]/messages |
| Invoice sent | Agency | See `lib/server/invoices/notify.ts` | partner/invoices POST |
| Invoice accepted or returned | Partner | See `lib/server/invoices/notify.ts` | budget/projects/[projectId]/invoices/[invoiceId]/decision POST |
| Agreement signed | Counterpart | "[Party] signed the agreement for [Project]" | agreements PATCH |
| Agreement declined | Counterpart | "[Party] declined the agreement for [Project]" | agreements PATCH |
| NDA signed (partner notifies agency) | Agency | "[Partner] has signed the NDA for [Scope]" | partner/rfps/[id]/nda-notify |
| NDA confirmed (agency unlocks access) | Partner | "Your NDA has been confirmed - [Scope] is now accessible" | partnerships PATCH |
| New user signup | hello@withligament.com | "New Ligament signup - review required" | admin/notify-new-user |

**Notification gaps (flagged, not yet implemented):**
- Partner pool invite - invite sends and appears in /agency/pool but Resend email never fires (P1 backlog)
- Onboarding acknowledged by partner - agency notification
- Meeting request acknowledgment
- Feedback seen state (partner_seen_feedback_at not tracked)
- Message read receipts (no per-user last-read marker)

---

## Open Items Backlog

| Priority | Item | Notes |
|----------|------|-------|
| P1 | Partner pool invite - no email notification | Invite sends and appears in `/agency/pool` but Resend email never fires. Check Vercel function logs for the invite POST endpoint. Likely missing email template or Resend API key scope issue. |
| P2 | Vercel env var security | `RESEND_API_KEY`, `BLOB_READ_WRITE_TOKEN`, `POSTGRES_PASSWORD`, `POSTGRES_PRISMA_URL`, `POSTGRES_URL` flagged "Needs Attention" - mark as Sensitive in Vercel dashboard. 2-min UI fix, no code changes. |
| P3 | QA Smoke Test v5 Sections 1+ | Section 0 (Regression) completed April 29. Sections 1+ not started. |
| P4 | Pool page SWR conversion | `loadPartnerships` / `loadAccessRequests` in `/agency/pool` still use raw useEffect + fetch. Convert to `useFetch`. |
| P5 | Supabase Pro upgrade | When first paying customer lands - unlocks pgBouncer Transaction mode. |
| P6 | `/api/projects/[id]` session fix | Route exists but session auth broken. Frontend works around it. Long-term: fix by adding to middleware matcher carefully or migrate to service role key. |
| P8 | Numeric insurance-limit parser - DONE | Implemented in `lib/insurance-limit-parser.ts` (`parseInsuranceLimit`, `meetsInsuranceMinimum`), tested in `lib/insurance-limit-parser.test.ts` (run via `npx tsx`). Wired into the `/agency/bids` Business Criteria section: a held limit that fails the required minimum now upgrades the badge to Missing; an unparseable limit on either side keeps the old presence-only Met badge with a "Limit not auto-verified" hint rather than guessing. |
| P9 | `profiles.credentials` shape inconsistency | `app/partner/profile/page.tsx` writes it as an object array (`{ id, title, client, year, relevant_context }`); `app/agency/pool/page.tsx` writes it as a plain string array (add/remove tag pattern). Same column, two incompatible serializations. Not fixed - needs a decision on canonical shape plus a read-side migration for existing rows. |
| P10 | Wire COI upload to `coi_on_file` - DONE for COI | `/partner/legal` COI row now uploads via `/api/upload`, then saves the returned URL to `profiles.business_criteria.insurance.coi_document_url` and sets `coi_on_file: true` in the same action (no new migration - added as a JSONB key via `lib/business-criteria.ts`). Page load restores "complete" status from persisted state instead of defaulting to local-only. EIN Verification and W-9 Form rows on the same checklist are still local-only status (not fixed in this pass, by design - see original note). |
| P11 | Partnership Context accordion | `/partner/profile` "Partnership Context" section uses a single dropdown to select one partnership at a time for editing. Replace with an accordion showing all partnerships with expand/collapse, so partners can see and edit multiple partnership contexts without switching the dropdown back and forth. |
| P12 | Dual-role base-role bug in API routes - DONE for (a)/(b) | Audited every `role === "partner"/"agency"` (and negated) check across `app/api/**` and `contexts/paid-user-context.tsx`. Fixed ~31 partner- and agency-side authorization gates to accept `role === "x" || active_role === "x"`, plus `checkFeatureAccess()` in `paid-user-context.tsx` (added `activeRole` state so a dual-role user active as partner never sees the upgrade paywall). Left 4 billing-coupled routes unchanged - see P13. |
| P13 | Billing-coupled AI routes: dual-role intent unclear | `app/api/agency/msa/ai-schedule/route.ts`, `app/api/agency/payment-synthesis/route.ts`, `app/api/ai/master-brief/route.ts`, `app/api/documents/extract-text/route.ts` all gate AI feature access on `profile.role` combined with `is_paid`/`is_admin`. Deliberately left on base-role-only checks during the P12 audit - unclear whether a dual-role user's own billing status or their currently-active portal should govern access to a paid AI feature. Needs a product decision, not a blind pattern-match fix. |
| P14 | Missing bid action timestamp columns | Bid activity timeline (`lib/bid-timeline.ts`) only shows RFP sent / Bid submitted / Feedback received / Awarded because those are the only action timestamps that exist. `shortlisted_at`, `meeting_requested_at`, and `declined_at` don't exist as columns - `partner_rfp_responses.status` only tracks current state, not when it changed. Would need: `ALTER TABLE partner_rfp_responses ADD COLUMN IF NOT EXISTS shortlisted_at timestamptz, ADD COLUMN IF NOT EXISTS meeting_requested_at timestamptz, ADD COLUMN IF NOT EXISTS declined_at timestamptz;` plus setting them in the PATCH handler (`app/api/agency/rfp-responses/[id]/route.ts`) wherever `status` transitions to each value. Not migrated in this pass per instruction. |
| P15 | "Awarded" timeline entry unavailable for guest bids | `project_assignments.awarded_at` is keyed by `(project_id, partnership_id)`, but `rfp_magic_tokens` (guest/magic-link bids) has no `partnership_id` at all - there is no key to join against. The guest response page's Status & Feedback timeline will never show an "Awarded" entry even when a guest bid is awarded. Would need either a `partnership_id` backfill path for guest-to-partner conversions, or a denormalized `awarded_at` directly on `partner_rfp_responses`. |
| P16 | New env var: `WEBHOOK_SECRET` | Added to protect `/api/admin/notify-new-user` (security fix - route previously had no auth and would mint a real grant-access token for any POSTed `{record:{id,email}}`). Must be set in Vercel and on the Supabase DB webhook that calls this route, sent as the `x-webhook-secret` request header. Until set, the route returns 401 for all callers including the legitimate webhook. |

---

## What Shipped April 28-29 + June 4

### April 28
- Project detail page at `/agency/projects/[id]`
- Dashboard project cards link to detail page
- Partnership notes timestamped log
- RFP draft state persisted per project in localStorage
- Dual-role toggle end-to-end
- Admin Grant button via server route
- SWR global config, parallel API queries, useFetch on RFPs, stale-while-revalidate headers
- 48 TypeScript errors cleared

### April 29
- Project detail page fixed (was 404 - folder was `project` not `projects`)
- Project detail save fixed (uses browser Supabase client directly)
- Dashboard budget display fixed (reads `budget_range` not hardcoded 0)
- Avatar/logo system overhauled - user photo vs company logo separated (migration 048)
- Supabase Storage `avatars` bucket created (public)
- Upload route updated - images to Supabase Storage, docs to Vercel Blob
- `company_linkedin_url` - required at signup, auto-populates company settings both portals (migration 049)
- `personal_linkedin_url` - optional, in user settings both portals (migration 049)
- Auth callback `syncUserProfile` now syncs `company_linkedin_url` to existing profiles on email confirmation
- Public profile modals on `/partner/discover` and `/agency/pool/marketplace`
- "No contact email" replaced with "Request collaboration access" CTA
- Request Access modal fixed to solid white background

### June 4
- AI routes fixed - switched from Vercel AI Gateway to `@ai-sdk/anthropic` direct
- Installed `@ai-sdk/anthropic` package
- All three AI routes now use `anthropic("claude-sonnet-4-20250514")` pattern
- `ANTHROPIC_API_KEY` confirmed in Vercel env vars (Production + Preview)

---

## Standard Prompt Preamble by Change Tier

### Tier 1 - Isolated UI change (copy, style, layout)
No preamble needed. Write the fix directly.

### Tier 2 - Single API route or component
Add to prompt:
```
Before implementing, identify what calls this route and what
it calls. Confirm changes do not break any callers or
downstream consumers. List findings before writing code.
```

### Tier 3 - New feature (schema + API + UI)
Add to prompt:
```
Before writing any code, audit and report:
SCHEMA: New columns/tables needed? Conflicts with existing?
RLS: New RLS policies needed? Existing policies still correct?
API: What existing routes read/write affected tables?
EMAIL: Recipient resolved from profiles? Correct portal URLs?
       Branded template used? siteBaseUrl() used?
UI: What components consume this data? Null handling correct?
TYPES: TypeScript types needing updates?
AUTH: New routes need middleware public path update?
Only proceed after reporting all findings.
```

### Tier 4 - Cross-cutting change (auth, middleware, context, shared utils)
Add to prompt:
```
Before writing any code, audit EVERY consumer of the
thing being changed. List every file that imports or
calls the affected module. For each consumer, confirm
the change will not break existing behavior. Fix any
blocking issues found before the main implementation.
Apply the broadest possible fix - not just the specific
instance, but every occurrence of the same pattern
across the entire codebase.
```

---

## Broad Fix Pattern

When fixing any bug or implementing any feature, always:
1. Fix the specific instance identified
2. Audit the entire codebase for the same pattern
3. Fix all instances in the same prompt/operation
4. Return a complete list of every file changed

This prevents fix - redeploy - discover same bug elsewhere cycles.

---

## Deploy Sequence

```bash
git add -A && git commit -m "type: description" && git push
```

Commit message types: `feat`, `fix`, `chore`, `refactor`

Migration sequence (always before deploying dependent code):
1. Create SQL file in supabase/migrations/
2. Run in Supabase SQL Editor
3. Confirm "Success. No rows returned"
4. Update migrations table in this file
5. Then deploy code

Never use `vercel deploy` or Vercel CLI - always deploy via git push.

---

## Post-Deploy Verification

After every deploy, run this in Cursor:
```
The following files were just changed and deployed.
For each, identify any downstream component, API route,
or email that could be affected and verify it still
works correctly. Flag anything that looks broken without
fixing it yet - return a list of risks only.

[paste changed files list]
```

---

## How Claude Works With G

- G pastes Cursor responses, terminal output, file contents
- Claude diagnoses before building - check middleware, DB, file integrity, DevTools, Vercel logs first
- Claude writes prompts G can paste directly - one change at a time
- After every Cursor file write: run `grep -c "http://" filename` to check for corruption
- Always specify **Mac Terminal** vs **Cursor terminal** for every command
- `npx tsc --noEmit` before every commit - must be exit code 0
- Deploy: `git add -A && git commit -m "..." && git push` from Mac Terminal

---

## Session End Checklist

Before ending any dev session:
- [ ] All changes committed and pushed
- [ ] This file updated with new migrations
- [ ] Open issues backlog updated
- [ ] Notification gaps updated
- [ ] TypeScript clean (npx tsc --noEmit = exit 0)
- [ ] QA checklist updated if new features added
