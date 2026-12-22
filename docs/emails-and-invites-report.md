# Emails and invitations: report

**READY.** All five faults are fixed or confirmed fixed, and the only smoke failure left is the agency
status override, as expected. 2026-12-22, branch `fix/emails-and-invites`. Not pushed. No migration.

## Items

| Item | What a user saw before | What they see now | Commit |
|---|---|---|---|
| 1. Emails to the other company | The screen reported success and in-app notifications arrived, but no email reached any company created since migration 079. Older companies: the founder only | Every person at the other company gets one email per event, except people who turned email off and the person who acted | `e36dcc0` |
| 2. Honest email answer | Already fixed on main by `bd1f868`: a refused email now counts as not sent, and the contact form says so | No change needed. Confirmed by its tests, and every caller handles "not sent" | none (`bd1f868`) |
| 3. Inviting a vendor twice | Success, a second pending copy of the vendor, and another email | "This vendor already exists in your pool." Nothing is added or sent | `b33a170` |
| 4. Payment schedule name | "Vendor" | The vendor's company name, also in agreements, payment synthesis and the agreement schedule | `b3a98d6` |
| 5. Email scan | Vendors already in the pool could be offered as new | They are recognised, by address or by company | `ad464d4` |

`5dae86b` holds the new smoke checks and removes the labels of the fixed faults.

Item 3 also corrected related mistakes: a colleague of a pool vendor is no longer added as a second
vendor by a broadcast; a terminated vendor is invited again on the existing row; and a guest bid from a
vendor with a newer account is saved under the vendor's company. From reading the code, the database
would have refused that bid and it would have been lost.

## Smoke on staging

| | Passed | Failed | Not run |
|---|---|---|---|
| Before (from the brief) | 75 | 9 | 4 |
| After (run `scn20261222fbcee5`) | 96 | 1 | 4 |

- Failed: `delivery.agency-can-override`, the agency status override. Left failing and labelled.
- Not run: `onboarding.outsiders-cannot-download`, `onboarding.outsiders-cannot-delete`,
  `onboarding.forged-row-cannot-read-file`, `onboarding.forged-row-cannot-delete-file`. They need a file
  store that staging does not have.
- New checks: one email per person per event, and no email outside the two companies. The 24 captured
  emails were also read one by one. The only other address is the existing copy to
  `hello@withligament.com` on bids and awards, captured and not sent.
- Only that run was cleaned, by id. The proof found the other 82 rows unchanged, so the owner's run
  `scn20261222bbfba5` was not touched.

## Emails that will start arriving in production

"Everyone" excludes people who turned email off and the person who acted. Older companies already got
most of these, but only the founder did; their colleagues will now get them too.

| Event | Who receives it | Seen on staging |
|---|---|---|
| Vendor accepts an invitation | Everyone at the agency | Yes |
| Vendor declines an invitation | Everyone at the agency | No |
| Vendor submits or revises a bid | Everyone at the agency, one copy to hello@ | Submit only |
| Vendor signs a non-disclosure agreement (NDA) | Everyone at the agency | No |
| Vendor posts a status update | Everyone at the agency | Yes |
| Agency gives feedback on a bid | Everyone at the vendor, one copy to hello@ | No |
| Agency awards a bid | Everyone at the vendor, one copy to hello@ | Yes |
| Agency declines a bid | Everyone at the vendor, one copy to hello@ | No |
| Agency sends onboarding documents | Everyone at the vendor | Yes |
| Agency resolves a status update | Everyone at the vendor | Yes |
| Agency confirms an NDA | The address the request was sent to; everyone at the vendor only if there is none | No |
| Agency confirms a master services agreement (MSA) | Everyone at the vendor | No |
| Agency closes a request or marks it not selected | Everyone at the vendor. Before, the typed address | No |
| Agency pauses or ends a partnership | Everyone at the vendor. Before, the typed address | No |
| Guest submits or revises a bid | Everyone at the agency. Before, one person only | No |
| Guest is added to the pool | Everyone at the agency. Before, one person only | No |

A guest's first bid can bring each agency person two emails, one about the bid and one about the pool.
That was already the design.

## Live checks after release

1. Have a test vendor accept an invitation. Everyone at the agency gets one email.
2. Have that vendor bid, then award it. The agency's people get the bid email and the vendor's people
   get the award email, once each.
3. Turn email off for one colleague and repeat a status update. That colleague gets nothing.
4. Invite a vendor who is already in the pool. The message appears and the pool count stays the same.
5. Open the payment schedule. Milestones show company names.
6. Run the email scan. A vendor in the pool is not offered as new.
7. If no email arrives, check that `SUPABASE_SERVICE_ROLE_KEY` is set in production. Without it the
   lookup falls back to the old behaviour. A log line says so, without addresses.

## Not tested

- Real email delivery, AI (artificial intelligence) calls and production, by instruction. The payment
  synthesis, agreement schedule and email scan routes were therefore type checked, not run.
- The events marked "No" above, on staging. They share the lookup and sending code that was tested.
- Older companies, where the company id equals a person's id, on staging. Offline tests cover them: one
  email, not two.
- Re-inviting a contact, a removed vendor or a terminated vendor, and guest bids, on staging. The
  invitation decision has offline tests.
- The screens in a browser.

## For the owner to know

- **Removed vendors with an account.** Inviting one still adds a second row, as today. From reading the
  code, that row can never be claimed and may block the vendor's other invitations. It waits for the
  ruling on adding back a former vendor.
- **Other old lookups remain.** `app/api/projects/[id]/messages`, `agreements/[agreementId]` and the
  update in `assignments` still look a company up as a person. No screen was found calling them. The
  guard lists 8 such lookups in total, down from 13.
- **Addresses in logs.** The new code logs none. Older log lines for guest bids still print the guest's
  address.

## Checks

- All 32 test files passed, the organization id guard passed with no regressions, `pnpm build` passed,
  then `pnpm exec tsc --noEmit` passed.
- The server on port 3200 is stopped. `next-env.d.ts` is as on main.
- Refused commands: removing two scratch files (`.scenario/email-new.ts`, `.scenario/email-tail.txt`,
  git-ignored and harmless), `lsof` to inspect ports, and `git checkout` of `next-env.d.ts` (the build
  restored it).
