# Removing somebody's data (draft for the owner)

Status: draft, 2026-12-23. Nothing in the product removes an account, a person or a company. Until it does,
this is done by hand, by you, in the order below. The privacy page promises removal on request (section 8),
so a request needs an answer. A lawyer should confirm the deadline and what must be kept.

**Practise on staging first, with a fictional company.** The order for a whole company is the one the scenario
tool uses and proves on staging (`scripts/scenario/clean.ts`). Removing ONE side of a shared record has not
been tried anywhere.

## 1. When a request arrives

1. Write down the date, who asked, and for what: one person, or a whole company.
2. Check it is really them. Answer the address on the account, not the address the request came from. For a
   company, the owner of that company must ask.
3. Ask whether they want a copy first. There is no export. You would have to collect it by hand.
4. Pause the account the same day: Administrator page, "Pause", for an agency. A vendor has no pause: change
   nothing yet, but tell them the date you received the request.
5. Say what the other side keeps (section 5) before you remove anything. Removal cannot be undone.

## 2. Before you touch anything

- Supabase, Database, Backups: note the time of the last backup.
- Look up the ids and keep them beside you. A company's id is **not** the person's id. In four of the first
  twenty companies, and in every new one, the two differ. Never use one for the other.

```sql
select p.id as person, p.email, m.org_id as company, o.name, m.role
from public.profiles p
join public.org_members m on m.user_id = p.id
join public.organizations o on o.id = m.org_id
where lower(btrim(p.email)) = lower(btrim('THE ADDRESS'));
```

- Count the colleagues of the company. If there are others, it is one PERSON who leaves, never the company.

## 3. One person leaves, the company stays

1. If they are the company's only owner, make a colleague the owner first.
2. Mailbox: if they connected one, open `email_connections` for that person. It holds the names, addresses and
   subject lines the scan found. Delete the row. Ask them to remove Ligament in their Google or Microsoft
   account too.
3. Colleague invitations sent to their address: `org_invitations`.
4. Their picture: Supabase, Storage, bucket `avatars`, the folder with their person id. This bucket is public:
   anyone with the address can open the picture until it is deleted.
5. **Do not press "Delete user" yet.** Deleting the sign-in also deletes the person's profile, and some older
   tables delete their rows together with the profile. Where the person founded an older company, the company's
   shared records could go too. Instead:
   - Remove their row in `org_members`. They lose access at once.
   - Replace the name and address on their `profiles` row with "Former colleague" and an address that cannot
     receive mail.
   - In Supabase, Authentication, change the address the same way, or ban the user.
6. The records they made stay with the company, without their name.

## 4. A whole company leaves

Take the files first, while the rows that name them still exist. Then the rows, children before parents.

**Files**

| Where | What | How to find it |
|---|---|---|
| Vercel Blob (private) | Contracts, briefs, onboarding documents | `project_documents`, `onboarding_package_documents`, `agency_library_documents`, `source_documents` hold the address |
| Vercel Blob, folders `partner-rfp-bids/<person id>` and `partner-documents/<person id>` | A vendor's bid files, certificates, documents | One folder for each person of the company |
| Vercel Blob, folder `rfp-guest-uploads/` | Files sent with guest bids | The bid's `attachments` |
| Supabase Storage, bucket `avatars` (public) | Logo and pictures | Folder with the company's or person's id |

A file somebody began to upload and never attached is not listed in any table. Look in the company's folders.

**Rows, in this order**

1. Notifications and activity: `notifications` (by person), `milestone_events` (by company).
2. Delivery: `delivery_review_scores`, `delivery_review_private`, `delivery_reviews`, `partner_status_updates`,
   `project_messages`.
3. Onboarding and documents: `project_documents`, `onboarding_package_documents`, `onboarding_packages`.
4. Money: `payment_milestone_receipts`, `payment_milestones`, `client_cash_flow`, `msa_agreements`, and vendor
   invoices once that part is live.
5. Work: `assignment_agreements`, `project_assignments`.
6. Bids: `bid_comparisons`, `bid_decompositions`, `bid_evaluation_scores`, `bid_evaluations`,
   `bid_scoring_templates`, `bid_scoring_criteria`, `partner_rfp_response_versions`,
   `partner_rfp_response_private`, `partner_rfp_responses`.
7. Requests: `partner_rfp_inbox`, `rfp_magic_tokens`, `rfp_record_lines`, `rfp_records`.
8. Budget: `ledger_entries`, `budget_document_ingests`, `source_documents`, `budget_category_merges`,
   `budget_lines`, `budget_project_categories`, `budget_template_categories`.
9. Projects and clients: `project_leads`, `projects`, `clients`, `agency_library_documents`.
10. Relationships: `partnership_private_reliability`, `partnership_private_notes`, `partnership_owners`,
    `vendor_expertise_assignments`, `partner_access_requests`, `partnerships`, `vendor_expertise_tags`.
11. The company: `usage_tracking`, `org_invitations`, then `organizations`. Its memberships go with it.
12. The people: Supabase, Authentication. Their `profiles` rows go with them.

Every table from step 1 to 11 names the company in `org_id`, `lead_org_id` or `vendor_org_id`, or belongs to a
row that does. The database refuses to delete a company something still points to. That refusal is a help: read
which table it names, and look there. Do not switch the rule off.

**Not tied to a company:** `contact_submissions` (by address), and older tables that may still hold rows
(`agency_partner_invitations`, `onboarding_deployments`, `shared_documents`, `partner_vouches`).

**Other places**

| Place | What it holds | What to do |
|---|---|---|
| Resend | Every email sent, with addresses | Dashboard. Check how long it keeps them |
| Your mailbox, hello@withligament.com | Contact messages and new sign-ups. Until December 2026 also copies of bids and decisions | Search for the company and delete |
| Sentry | Error reports. Since December 2026 without names, addresses or guest links. Older reports may hold them | Search for the address and the company name |
| Anthropic | Text sent for artificial intelligence (AI) features | Check your agreement for how long it is kept |
| Vercel | Server log lines, some with addresses in older versions | They expire on their own. Check your plan |
| Supabase backups | Everything, until the backup is too old | Tell the person how long that is |

## 5. What the other side keeps

This needs your decision and a lawyer's. The draft position:

- **An agency leaves.** Vendors keep the requests they answered, their own bids, the work they were awarded and
  the payments they confirmed. Those are the vendors' business records too. The agency's name stays on them.
  Its private notes, scores, budgets and client names go.
- **A vendor leaves.** Agencies keep the bids they received, awards, signed documents and payment records, with
  the vendor's company name. The vendor's profile, contact person, certificates and rates go.
- **A guest asks.** The agency that invited them holds the bid. Send them to the agency, and remove the guest's
  contact data only when the agency agrees or the law requires it.

Because shared rows stay, the company row behind them must stay too. In that case do not delete the company.
Empty its private fields, remove its people, and leave the name.

## 6. Afterwards

1. Search the database for the address and the company name once more.
2. Write to the person: what was removed, what was kept and why, and when the last backup with their data ends.
3. Keep only the date, the request and your answer.

## What would make this safe

A small program that lists everything first, removes one side only, and proves it on staging. It needs a
database migration, because some records must outlive the company they name.
