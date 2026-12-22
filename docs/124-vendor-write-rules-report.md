# 124: the vendor write rules 122 left out

Branch `feat/124-write-rules`, 2026-12-22, unattended. Migration 124 is authored and **not applied**. It was
run only against a local copy of the live structure with fictional rows. The design is
`docs/vendor-write-pass-2-design.md` and the stopped report at commit `c3f0429`.

## 1. What a vendor can no longer do

- Post an activity entry about another company's RFP (Request for Proposal) or bid, a project it was not
  awarded, or another agency's project.
- Choose the date of an entry, or put its own text in one. The scope name comes from the RFP; a status update
  keeps only the percentage and the status code.
- Post an "accepted" or "declined" line for an invitation it did not accept or decline.
- Create an invitation request that is already approved, reviewed or backdated.
- Read or change rows of the unused `agency_partner_invitations` table.
- Vouch for itself.

Also closed, on the agency side: a person whose email is on an invitation request can no longer rewrite who
asked; an agency entry, a payment milestone or an onboarding deployment can no longer name another agency's
vendor.

## 2. Ruling 31

The guard allows `invitation.accept` and `invitation.decline` from a vendor session only when all of this holds:
the partnership is set and is the subject; its lead agency is the entry's organization and its vendor is the
entry's vendor; that vendor is one of the signed-in person's organizations; the actor is that person; and the
partnership is already active (accept) or terminated (decline). The text is emptied. The two existing screens
write exactly this, after the partnership is saved, so they needed no code change.

What remains: a vendor that really accepted can post the same true line more than once.

## 3. Choices made without the owner

Rulings 29, 30, 32, 33 (b), 34 (a), 38 and 39 use the options the report recommended. The rest:

- **The live structure has no trigger on any of the six tables**, so there is no stale trigger to drop.
- **`invitation_requests` has `reviewed_at` and no `updated_at`.** The guard and drift row B5 use the real columns.
- **124 needs 126.** After 126 a vendor cannot read `projects`, so the report's plan for status updates would
  have refused every one. The guard asks `vendor_awarded_projects()` instead.
- **A row marked `vendor` is checked even when the writer also belongs to the agency.**
- **Feed rows whose project was deleted do not stop 124.** Deleting a project leaves its feed rows behind.

## 4. Write paths checked

| Path | With 124 |
|---|---|
| Vendor accepts, declines (`app/api/partnerships/route.ts`) | passes |
| Vendor status update, opened RFP, NDA notice (three `app/api/partner` routes) | passes |
| Vendor submits or revises a bid (`app/api/partner/rfps/[id]/response/route.ts`) | passes; **changed**: sends the bid's own organization |
| Guest bid, magic link entries | service role, not affected |
| Agency re-invites a vendor (`app/api/partnerships/route.ts`) | **changed**: uses the partnership's agency |
| Agency deploys onboarding, sends a package | **changed**: use the project's and the partnership's agency |
| Agency broadcast; bid shortlist, meeting, feedback, award, decline | covered by the fallback below |
| Every other agency entry | passes |
| Agency adds a payment milestone (`app/api/agency/msa/milestones/route.ts`) | **changed**: a vendor of another agency is a 400, not a 500 |
| Agency edits, marks paid, deletes a payment milestone | passes |
| Vendor asks for an invitation (`components/request-invitation-modal.tsx`) | passes |
| Agency vouches, removes a vouch (`app/agency/pool/[partnerId]/page.tsx`) | passes |
| `agency_partner_invitations` | no code reads or writes it |

**The fallback** is in the feed's one insert path, `lib/milestone-events.ts`. If the database refuses an
agency batch, the code finds which entries name another agency's partnership and saves the batch again without
that link. Before 124 nothing is refused and nothing extra runs. Only a person in two or more agencies can
reach it. Without it, one such entry would lose a whole broadcast's lines.

## 5. Results, local copy

- Orders 122, 126, 123, 127, 125, 124 and 122, 126, 123, 127, 124, 125: both complete on a copy with no
  project (33 partnerships, 20 organizations, 20 profiles). Each also completes on a copy with projects.
- Pre-apply test: 93 of 93 in all four runs, 0 failed, 0 inconclusive.
- Public policies: 167 to 163 with 125 in, 160 to 156 without it, 163 at the end of both orders. A second run
  changes nothing. 125's own test passes on top of 124 (58 of 58).
- Down files in reverse: 0 differences after each one, and 0 from the live structure at the end.
- The test can fail: 21 rules were weakened one at a time. 18 were caught. The other 3 stayed safe because
  a second rule covers each.
- Each of the nine drift rows, a missing 122, a missing 126 and an extra policy all make 124 refuse.

The local database is PostgreSQL 19.0; the live one is 17.6.

## 6. Order

Code first, then 124. The code works before and after. Apply 125 before or after 124, either works. If 124 ever
has to be undone, run its down file **before** 126's; 126's down file does not check this.

## 7. Found, not fixed

- `app/partner/projects/page.tsx:385`: a vendor's "payment received" button updates `payment_milestones`, which
  no rule allows a vendor to do. It changes nothing and shows no error. The status it sends is not valid either.
- `app/api/projects/route.ts` sends an actor email together with an actor id, so every project creation logs an error.
- A vendor in two vendor organizations who opens an RFP sent to the other one still loses that feed line. This is
  true today and 124 does not change it.
- `onboarding_deployments.org_id` and `payment_milestones.response_id` are still not tied to the project.
- A vendor can still write many true entries.
- `LIGAMENT_CONTEXT.md` has two notes below the table that say 124 has no file. Left alone: another branch is
  editing that file.
- The capture design named 124 and 125. 125 is now vendor expertise, so its second migration became 129.
