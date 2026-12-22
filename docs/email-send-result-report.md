# Email send result: report

Branch `fix/email-send-result`, 2026-12-22. Code and tests only. No migration, nothing under `supabase/`.
Code commit: `bd1f868`.

## The bug

Confirmed. `sendTransactionalEmail` (`lib/email.ts`) returned `true` whenever Resend did not throw. Resend
never throws on a refusal: it returns `{ data: null, error }`, and that includes a network failure. With the
real library and a simulated 422 refusal, the old helper returns `true` and the new one returns `false`.

It also caused false records, all now corrected by the helper fix: `invitation_sent_at` was stamped (the
vendor sat in "Invited"), Lightning sends were recorded as sent, and the vendor resend event was logged.

**Where the brief and the code differ**

- The RFP broadcast and invite resend routes did not use the helper. They called Resend directly, with the
  same mistake (three sends).
- The bug is wider than the helper. Several screens ignored the result even when it was correctly false.
- The colleague invitation, the guest invitation card and the vendor pool resend already handled a false
  result honestly. They only needed the helper to stop lying.

## The helper now

- Returns `true` only when Resend accepted the message. Never throws.
- Logs the provider's error code and HTTP status only. Not the recipient, subject, body, or Resend's message
  text, because that text can quote an address back.
- Accepted is not delivered. A later bounce is still invisible to the app.

## Every caller

Line numbers are after the change. "Purpose" means the email is the point of the action.

### Purpose of the action

| Where | Sends | Result used before | On failure, the user now sees |
|---|---|---|---|
| `app/api/partnerships/route.ts:794` | Vendor pool invitation | Only for the sent stamp | "The invitation is saved, but the email did not go out..." and to resend from the vendor pool |
| `app/api/partnerships/route.ts:660` | Re-invitation after an ended partnership | Only for the sent stamp | Same |
| `app/api/agency/pool/resend-invitation/route.ts:71` | Pool Send / Resend Invitation | Yes | "The invitation email did not go out. Please try again in a few minutes." |
| `app/api/agency/rfp/magic-link/route.ts:571` | Guest link, first send | Yes; the Lightning screen ignored it | Card and wizard: existing wording. Lightning: amber line pointing to Copy all links |
| `app/api/agency/rfp/magic-link/route.ts:848` | Guest link, resend | Yes | Existing wording |
| `app/api/org/invitations/route.ts:327` | Colleague invitation | Yes | Existing wording: created, email could not be sent, revoke and try again |
| `app/api/agency/broadcast-rfp/route.ts:805` | RFP to pool vendors | No (direct Resend) | Names listed: saved, not emailed, contact them directly |
| `app/api/agency/broadcast-rfp/route.ts:849` | RFP to typed addresses | No (direct Resend) | Same, by address |
| `app/api/agency/broadcast-rfp/resend-invite/route.ts:147` | Renewed RFP invite | No (direct Resend) | Error response, and a retry now works. No screen calls this route |
| `app/api/partner/rfps/[id]/nda-notify/route.ts:102` | Vendor tells agency the NDA (non-disclosure agreement) is signed | No | "The email to the agency did not go out, so they have not been notified..." |

### Side effects: the action succeeds, the failure is logged

| Where | Sends | Result used | User sees on failure |
|---|---|---|---|
| `app/api/projects/[id]/onboarding-packages/route.ts:445` | Onboarding documents ready | Now yes | Package still saved. The pop-up no longer claims the vendor was emailed |
| `app/api/projects/[id]/onboarding/deploy/route.ts:196` | Onboarding package ready | No | Nothing. No mounted screen uses this route |
| `app/api/partner/rfps/[id]/response/route.ts:512` | Bid received, to agency | No | Nothing |
| `app/api/rfp/guest/[token]/route.ts:741` | Guest bid revised, to agency | No | Nothing |
| `app/api/rfp/guest/[token]/route.ts:888` | Bid confirmation, to vendor | No | Nothing |
| `app/api/rfp/guest/[token]/route.ts:913` | Guest bid received, to agency | No | Nothing |
| `app/api/rfp/guest/[token]/route.ts:947` | Vendor added to pool, to agency | Log only | Nothing |
| `app/api/agency/rfp-responses/[id]/route.ts:957` | Feedback on a bid | No | Nothing |
| `app/api/agency/rfp-responses/[id]/route.ts:1128` | Bid awarded | No | Nothing |
| `app/api/agency/rfp-responses/[id]/route.ts:1278` | Bid declined | No | Nothing |
| `app/api/agency/rfp-closure/route.ts:470` | Request closed | Now yes | Nothing on screen. The `emailed` count no longer includes refusals |
| `app/api/agency/projects/[projectId]/status-updates/route.ts:240` | Status update reviewed | No | Nothing |
| `app/api/partner/projects/[projectId]/status-update/route.ts:265` | Vendor status update | No | Nothing |
| `app/api/partnerships/route.ts:986` | NDA confirmed | No | Nothing |
| `app/api/partnerships/route.ts:1049` | MSA (master services agreement) confirmed | No | Nothing |
| `app/api/partnerships/route.ts:1205` | Invitation accepted | No | Nothing |
| `app/api/partnerships/route.ts:1350` | Invitation declined | No | Nothing |
| `lib/relationship-notifications.ts:162` | Partnership paused or ended | Yes, logged count | Nothing |
| `app/api/projects/[id]/agreements/[agreementId]/route.ts:157` | Agreement viewed, signed or declined | No | Nothing |
| `app/api/projects/[id]/assignments/route.ts:256` | New RFP, from a project assignment | No | Nothing |
| `app/api/projects/[id]/assignments/route.ts:368` | Vendor accepted or declined | No | Nothing |
| `app/api/projects/[id]/assignments/route.ts:462` | Project awarded | No | Nothing |
| `app/api/projects/[id]/messages/route.ts:305` | New message | No | Nothing |
| `app/api/contact/route.ts:91` | Website contact form, to Ligament | No | Success. See "For the owner" |
| `app/api/admin/notify-new-user/route.ts:148` | New signup, to admins | Yes | No user. Returns 500 if nobody was reached, which now works for refusals |

## What changed on screen

| Screen | Change | Where |
|---|---|---|
| RFP broadcast, final step | Heading "RFPs saved, but some emails did not go out", "prepared for" instead of "sent to", amber box listing who was not emailed. Includes pool vendors with no address on file | `app/agency/page.tsx:3192`, `:3210` |
| Lightning RFP, Confirmation | Amber row instead of a green tick | `app/agency/magic-rfp/page.tsx:1357` |
| Vendor Pool, invite pop-up | "Invitation Saved, Unable to Email" | `app/agency/pool/page.tsx:1025` |
| Discover Vendors | Result shown on the page. Before, it was written inside a dialog that had just closed, so nobody saw it, success included | `components/marketplace-content.tsx:226` |
| Onboarding pop-up | "Onboarding package saved, email not sent" | `components/stage-03-onboarding-workflow.tsx:1152` |
| Vendor NDA page | Shows the error instead of "Agency notified" | `app/partner/rfps/[id]/page.tsx:1292`, from the route |

New wording is in `lib/email-outcome-copy.ts`.

## Two choices made while you were away

1. **NDA notification.** Not on your list, but the email is the whole action. A refused email also locked the
   vendor out of retrying for 24 hours while the agency knew nothing. It now returns an error and does not
   record the agency as notified. To undo: remove the `if (!sent)` line in the route.
2. **Invite resend.** The route renews the invite for 30 days before sending, then refuses to resend a live
   invite, so a refused email blocked any retry for 30 days. It now puts the old expiry back. If that second
   write fails, it is logged and the invite stays renewed.

I also removed full email addresses, and two live guest-link tokens, from the log lines about failed emails.

## Direct uses of Resend

`lib/email.ts` is now the only file that uses it. A test fails if another file imports it.

## Checks

| Check | Result |
|---|---|
| `pnpm exec tsc --noEmit` | Pass |
| `pnpm build` | Pass |
| Lint, 18 changed files, before and after | 0 new problems |
| `lib/email.test.ts` (new) | 40 assertions pass: accepted, refused, thrown, missing key, the real library with a simulated network, wording |
| Route checks with a fake database (lab folder, not committed) | 11 pass: invite resend, NDA notification, pool resend |
| Related existing tests | 54, 45 and 19 pass |

**Not proven.** No screen was opened in a browser. The broadcast, partnership and onboarding routes were
type-checked and read, not run. The fake database does not enforce the live access rules; the expiry
restore updates the same row and column as the renewal just before it. PGlite was not needed.

`npx tsx`, the documented test command, was refused here, so the tests ran with plain `node` and a small
loader in the lab folder. No email was sent and no database or outside service was contacted.

## Browser check

Start the app with a deliberately bad key, so Resend refuses everything:
`RESEND_API_KEY=re_invalid pnpm dev`. Records are still saved to whichever database your local setup uses, so
use a test project and addresses at `example.com`.

1. Vendor Pool, invite `vendor-one@example.com`. Expect "Invitation Saved, Unable to Email", and the vendor
   under Discovered, not Invited.
2. Click Send Invitation on that vendor. Expect "The invitation email did not go out..."
3. Broadcast an RFP to `vendor-two@example.com`, not as a magic link. Expect the new heading and the address in
   an amber box.
4. Send a Lightning RFP to `vendor-three@example.com`. Expect an amber row, and Copy all links still working.
5. Restart without the bad key and invite an address you own. Expect the normal success message and the email.

## For the owner

1. **Check the logs after release** for `[email] not sent`. Refusals that were hidden will now show. This may
   explain the open backlog item "Partner pool invite - no email notification" in `LIGAMENT_CONTEXT.md`;
   I have not confirmed that.
2. **Past invitations may be wrong.** Vendors marked Invited before this fix may never have been emailed. The
   Resend dashboard shows which. Nothing was corrected in the data.
3. **There is no resend button for a broadcast.** The message says to contact the vendor directly. The
   `resend-invite` route exists, but no screen uses it and it only accepts expired invites.
4. **Large broadcasts** send one email after another with no retry, so hitting Resend's rate limit would lose
   some. They are now listed on screen, but not retried.
5. **The wizard's guest message says "Use Resend"**, but that button is on the wizard's last step, not the
   completion screen. Existing wording, left alone.
6. **The website contact form says success even if both the save and the email fail**, which loses the lead.
   Left alone as outside this brief.
7. **Full addresses remain in other log lines** not about failed emails, for example
   `app/api/agency/pool/resend-invitation/route.ts:153`.
8. **The agency's activity feed** still records "invited" for a pool invitation that was saved but not emailed.
