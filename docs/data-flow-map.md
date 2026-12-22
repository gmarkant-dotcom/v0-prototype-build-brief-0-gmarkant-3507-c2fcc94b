# Data flow map: what each stage of a project writes

Written 2026-12-22 on `feat/scenario-tool`, read-only from the code at `c2ce27f`. Every
claim cites the file and line it came from. Where a table's shape lives only in the live database
(no `CREATE TABLE` in the repository), that is said.

**How to read this.** A lead agency and its vendors move one project through ten steps. For each
step, the table below says what a person does, which route the app calls, and what happens to the data:
rows written, database triggers that run, in-app notifications, activity events, emails, artificial
intelligence (AI) calls and stored files. "Activity event" means a row in `milestone_events`, the
breadcrumb log that feeds the activity feed (`lib/milestone-events.ts:275`). "Notification" means a
row in `notifications`, the bell in the top bar (`lib/notifications.ts:197`).

Short words used below:

- **Agency** is the lead agency (a paid lead-agency organization). **Vendor** is the partner agency.
- **Organization** (org) is a company. Since migration 079 it has its own id, separate from any person's
  user id (`079_organizations.sql:1822-1824`).
- **RLS** is row level security: the database rules that decide which rows a signed-in person can see.
- **Service role** is the server's master key that skips RLS.

---

## How the app knows who is calling

Every API route builds a Supabase server client over the browser's cookies
(`lib/supabase/server.ts:9-34`) and asks Supabase who the user is
(`lib/api-auth.ts:30-38`). The middleware does not refresh sessions for `/api` paths
(`middleware.ts:178`), so a route sees exactly the cookie the caller sent.

Agency routes then apply gate **G1**: the caller's active organization must be a lead agency AND paid
(`organizations.is_lead_agency`, `organizations.is_paid`), resolved from the session, never from a role
column (`lib/api-auth.ts:44-104`, `lib/entitlements.ts`). Vendor routes check that the caller acts as a
partner (`lib/api-auth.ts:138-140`).

**Consequence for a test tool:** a test user is a real Supabase account with a password. Signing in
with that password produces the same cookie a browser holds, and every route accepts it. No new or
weaker sign-in path is needed.

## Step 0. A new account

| What happens | Detail |
|---|---|
| Who | Anyone signing up (the test tool uses the Supabase admin API to create the account) |
| Trigger | `handle_new_user()` on `auth.users` (`079_organizations.sql:1840-1920`) |
| Rows written | `profiles` (one row, role from sign-up metadata, defaults unpaid), `organizations` (a NEW id, not the user id; lead agency if role is not `partner`, else vendor), `org_members` (the person as `owner`) |
| Notifications, events, email | None from the trigger. A database webhook may call `app/api/admin/notify-new-user` (email to `hello@withligament.com`); it is configured in the Supabase dashboard, not in the repository |
| Then | An agency organization starts unpaid. Someone with the service role must set `organizations.is_paid = true` before any agency route admits it (`092_org_entitlement.sql:8`) |

## Step 0b. A colleague joins the agency

| What happens | Detail |
|---|---|
| Who | Agency admin invites; the colleague accepts |
| Routes | `POST /api/org/invitations` (`app/api/org/invitations/route.ts:51`), then `POST /api/org/invitations/accept` (`app/api/org/invitations/accept/route.ts:34`) |
| Feature flag | The invite route answers 404 unless `COLLEAGUE_INVITATIONS=true` (`route.ts:84`, `lib/feature-flags.ts:214`) |
| Rows written | `org_invitations` (pending, with a token, `route.ts:239`); on accept, `accept_org_invitation()` writes `org_members` and sets `profiles.active_org_id` if it was empty |
| Email | Invitation email with a `/join/<token>` link. The token is never returned in the response (`route.ts:337`) |

## Step 1. Agency adds a vendor (partnership)

| What happens | Detail |
|---|---|
| Who | Agency invites by email; vendor signs in and accepts |
| Routes | `POST /api/partnerships` (`app/api/partnerships/route.ts:448`); the vendor's `GET /api/partnerships` claims the invitation (`:337-338`); `PATCH /api/partnerships` with `status: active` accepts (`:1118`) |
| Rows written | `partnerships` (pending; `vendor_org_id` empty when the agency cannot see the invitee's profile, which is the normal case for a new account, `:741-748`); on claim `vendor_org_id` is set to the vendor's organization; on accept `status = active`, `accepted_at` |
| Triggers | Migration 093's partnership claim and column guard; 102's status-transition guard |
| Notifications | Invite: only when the vendor's organization was known at invite time (`:777`), so usually none. Accept: `partnership_accepted` to every agency member (`:1136`) |
| Activity events | `vendor.invite` (`:816`), `invitation.accept` (`:1171`) |
| Emails | Invitation to the vendor (`:790`); acceptance to the agency (`:1200`) |

## Step 2. Agency writes a private note about the vendor

| What happens | Detail |
|---|---|
| Route | `POST /api/agency/pool/[partnerId]/notes`, where `partnerId` is the vendor's organization id (`app/api/agency/pool/[partnerId]/notes/route.ts:144`) |
| Rows written | `partnership_private_notes` upsert (`lib/server/partnership-private-notes.ts:128-131`). Agency-only table, no vendor policy (migration 105) |
| Notifications, events, email, AI | None |

## Step 3. Agency creates a client and a project (draft)

| What happens | Detail |
|---|---|
| Routes | `POST /api/agency/clients` (`app/api/agency/clients/route.ts:115-119`), then `POST /api/projects` (`app/api/projects/route.ts:444`) |
| Rules | A project REQUIRES a client profile of the same organization (`app/api/projects/route.ts:491`, `lib/clients-server.ts:126-144`); a duplicate project name is refused with 409 (`:512`); the project quota is checked (`:478`) |
| Rows written | `clients`; `projects` (`status = draft`, `client_name` copied from the client profile, `:515-528`); `usage_tracking` may be created or read by the quota check (`lib/usage-tracking.ts:59-92`) |
| Activity events | `project.create`, agency-only (`app/api/projects/route.ts:554`) |
| Notifications, email, AI | None |

## Step 4. Agency sets up the budget

| What happens | Detail |
|---|---|
| Routes | `POST /api/agency/budget/projects/[projectId]/chart` with `action: add` or `copy_template` (`chart/route.ts:33`); `POST .../lines` (`lines/route.ts:33`) |
| Rows written | `budget_project_categories` (`lib/server/budget/chart.ts:155`, or the `budget_copy_template_to_project` function, `103_budget_core.sql:628`); `budget_lines` (`lib/server/budget/lines.ts:324`) |
| Triggers | `budget_lines_compute_estimate` sets the estimate from quantity, rate and multiplier (migration 116) |
| Who can see it | Agency only. No vendor policy on any budget table (migrations 103, 104) |
| Notifications, events, email, AI | None |

## Step 5. Agency broadcasts the request for proposal (RFP)

| What happens | Detail |
|---|---|
| Route | `POST /api/agency/broadcast-rfp` (`app/api/agency/broadcast-rfp/route.ts:85`) |
| Rules | The project must belong to the caller's organization (`:197-210`); each chosen vendor must have an ACTIVE partnership (`:322-352`); the budget of a line is hidden unless the agency releases it (`:300-301`); the client name is hidden unless `show_client_to_vendors` is true (`:125`) |
| Rows written | `rfp_records` and `rfp_record_lines`, the agency's own copy of the full RFP (`:612`, `lib/server/rfp-record.ts`); `partner_rfp_inbox`, one row per vendor per scope item, built only from the vendor-copy allow-list (`:652`, `lib/rfp-vendor-copy.ts`); `rfp_records.broadcast_at` set last (`:692`) |
| Triggers | `rfp_records_guard`, `rfp_record_lines_guard` (`118_rfp_records.sql:575`, `:635`), `partner_rfp_inbox_link_columns_guard` (`118:835`), the vendor-copy key guard (migration 120) |
| Notifications | **None in the app.** The vendor learns by email only |
| Activity events | `rfp.broadcast`, one per vendor row (`:747`) |
| Emails | One per vendor (`:807`, `:850`), sent through Resend directly, not through `sendTransactionalEmail` |
| AI | None. The vendor-text check (warn, never block) is local code (`lib/rfp-vendor-text-check.ts`) |

## Step 6. Vendor opens the RFP

| What happens | Detail |
|---|---|
| Routes | `GET /api/partner/rfps` (list, `app/api/partner/rfps/route.ts:104`), `GET /api/partner/rfps/[id]` (detail, `app/api/partner/rfps/[id]/route.ts:40`) |
| Rows written | List: may attach magic-link tokens and claim awarded ghost partnerships with the service role (`route.ts:73`, `:190`). Detail: `partner_rfp_inbox.viewed_at` on first open (`[id]/route.ts:104-105`) |
| Activity events | `rfp.view`, visible to the agency (`[id]/route.ts:163`) |
| What the vendor reads | An explicit column list, never `*` (`[id]/route.ts:52-58`) |
| Notifications, email, AI | None |

## Step 7. Vendor submits a bid

| What happens | Detail |
|---|---|
| Route | `POST /api/partner/rfps/[id]/response` with `status: submitted` (`app/api/partner/rfps/[id]/response/route.ts:129`) |
| Rules | Proposal, budget (JSON `{amount, currency}`) and timeline (JSON `{duration, unit}`) required (`:269-292`); term disclosures required when the RFP asks for them (`:298-302`); closed bidding refused (`:256`) |
| Rows written | `partner_rfp_responses` (`:369` or `:384`); `partner_rfp_inbox.status = bid_submitted` (`:406`); `partner_rfp_response_versions` (`:425`) |
| Triggers | `partner_rfp_responses_private_columns_guard` (migration 110). Migration 121's vendor write guard is authored, NOT applied |
| Notifications | `bid_submitted` to every agency member (`:520`) |
| Activity events | `bid.submit` or `bid.revise` (`:604`) |
| Emails | To the agency's contact, **with `cc: hello@withligament.com`** (`:505`) |
| AI | None. Owner ruling S-A: the agency generates the summary later (`:446-450`) |

## Step 8. Agency shortlists, then awards

| What happens | Detail |
|---|---|
| Route | `PATCH /api/agency/rfp-responses/[id]` with `status: shortlisted`, then `status: awarded` (`app/api/agency/rfp-responses/[id]/route.ts:220`) |
| Rules | The bid must belong to the caller's organization (`:253-269`); an awarded bid cannot change again (`:288`) |
| Rows written | `partner_rfp_responses.status` and stamps (`:812`); `partner_rfp_inbox.status` (`:830`); on award, `project_assignments` (`status = awarded`, `:1028-1044`) and `projects.status = active` (`:1089`) |
| Notifications | Award: `project_awarded` to every vendor member (`:1151`). Shortlist: none |
| Activity events | `bid.shortlist` (`:882`), `bid.award` (`:1166`) |
| Emails | Shortlist (`:957`) and award (`:1128`) to the vendor, **each with `cc: hello@withligament.com`** |

## Step 9. Agency records a payment milestone

| What happens | Detail |
|---|---|
| Route | `POST /api/agency/msa/milestones` (`app/api/agency/msa/milestones/route.ts:423`) |
| Rows written | `payment_milestones`, `status = pending` (`:508`). The table has no `CREATE TABLE` in the repository |
| Rules | The project must be the caller's; the response, if given, must be awarded and on this project (`:470-505`) |
| Notifications, events, email, AI | **None** |

## Step 10. Agency sends onboarding

| What happens | Detail |
|---|---|
| Route | `POST /api/projects/[id]/onboarding-packages` (`app/api/projects/[id]/onboarding-packages/route.ts:120`) |
| Rules | The partnership must be the caller's and active (`:193-205`) |
| Rows written | `onboarding_packages` (`:361`), `onboarding_package_documents` (`:391`; the package is deleted again if the documents fail, `:394`) |
| Notifications | `onboarding_deployed` to every vendor member (`:454`) |
| Activity events | `onboarding.package_send` (`:483`) |
| Emails | To the vendor (`:438`) |

## Step 11. A project document is uploaded

| What happens | Detail |
|---|---|
| Route | `POST /api/documents/upload` (form data, `app/api/documents/upload/route.ts`) |
| Files written | A PRIVATE Vercel Blob at `projects/{project}/assignments/{assignment}/{time}_{name}` (`:94`) |
| Rows written | `project_documents` with `blob_url` and `blob_path` (`:101`) |
| Download and delete | `GET /api/documents/[id]` streams `blob_path` (`app/api/documents/[id]/route.ts:78`); `DELETE /api/documents/delete` deletes `blob_url` (`app/api/documents/delete/route.ts:31`). On `main` neither checks that the path belongs to the row's project (PD-2, PD-3 in `docs/vendor-write-pass-2-design.md`); branch `fix/doc-routes-and-db-errors` adds that check; it was merged into `main` at `d6dfa05` during this run, after this map was read at `c2ce27f` |

## Step 12. Vendor reports delivery status

| What happens | Detail |
|---|---|
| Route | `POST /api/partner/projects/[projectId]/status-update` (`app/api/partner/projects/[projectId]/status-update/route.ts:110`) |
| Rules | The vendor must hold an awarded assignment on the project (`:157-201`); status and budget status from fixed lists (`lib/partner-status.ts`) |
| Rows written | `partner_status_updates` (`:209`) |
| Activity events | `status_update.post` (`:307`) |
| Emails | To the agency (`:260`) |
| Notifications | None |

---

## What blocks or cascades when a project is deleted

Read from the migrations on disk. The live database is authoritative: 079 copied each organization
foreign key's delete rule from the live constraint it replaced (`079_organizations.sql:824-828`), and
several tables (`payment_milestones`, `msa_agreements`, `rfp_magic_tokens`) have no `CREATE TABLE` in
the repository. Run the query in `docs/staging-setup.md` step 9 to read the real rules.

| Table | Points at projects | On delete |
|---|---|---|
| `budget_lines` | `103_budget_core.sql:494` | **NO ACTION: refuses** the project delete while any line exists |
| `source_documents` | `104_budget_ledger.sql:422` | **NO ACTION: refuses** |
| `ledger_entries` | `104_budget_ledger.sql:504` | **NO ACTION: refuses**. Ruling R2: entries are never deleted, so there is no DELETE policy; only the service role can remove one |
| `budget_project_categories` | `103:452` | CASCADE, but blocked by `budget_lines` and `ledger_entries`, which point at categories with NO ACTION (`103:501-503`, `104:525-529`) |
| `budget_category_merges` | `103:544` | CASCADE |
| `project_leads` | `097_project_leads.sql:316` | CASCADE. Its guard `project_leads_membership_guard` runs on INSERT and UPDATE only (`097:451-452`), so it does not refuse a delete |
| `delivery_reviews` | `066:20` | CASCADE |
| `rfp_records` | `118:437` | SET NULL. `rfp_records_guard` allows only this change to a broadcast record (`118:570-573`) |
| `partner_rfp_inbox` | `scripts/013:10` | SET NULL (pre-079 file; live rule unverified) |
| `brief_interpretations` | `055:2` | SET NULL |
| `project_assignments` | `scripts/010:73` | CASCADE (pre-079 file; live rule unverified) |
| `onboarding_packages` | `scripts/024:34` | CASCADE (unverified live) |
| `partner_status_updates` | `scripts/028:5` | CASCADE (unverified live) |
| `client_cash_flow` | `scripts/037:3` | CASCADE (unverified live) |
| `onboarding_deployments` | `scripts/012:5` | CASCADE (unverified live) |
| `payment_milestones`, `project_documents`, `project_messages`, `rfp_magic_tokens` | no file on disk | **unknown** |

So a project with a budget cannot be deleted by deleting the project row. The scenario tool's clean
command deletes ledger entries, source documents and budget lines first, then the rest, then the
project.
