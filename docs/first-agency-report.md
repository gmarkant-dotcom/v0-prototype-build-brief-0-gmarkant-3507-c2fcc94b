# A first agency and its vendors, on their own: report

**READY for a first outside agency, with four of your live checks (1, 2, 5 and 6) before you invite one.** On
staging, strangers get from sign-up to a paid and closed project with nobody helping. No real email was sent, so
only you can prove the emails arrive.

Branch `fix/first-agency`, 2026-12-23. Nothing is pushed, merged or migrated, and no switch was turned on. All
people and companies used are fictional, on staging. "New company" means one whose company id differs from its
founder's personal id: 4 of your 20 live companies, and every one from now on. Yours is not one of them.

## 1. The 21 items

| # | Status | What a person saw before | What they see now | Proof | Commit |
| --- | --- | --- | --- | --- | --- |
| 1 | done | A new company's name, contact, logo or email was missing or wrong on many screens | Its own name and contact person everywhere | smoke, with companies of the new kind | `1c4bb2c`, `fbc5be8` |
| 2 | done | The request was lost between email, sign-up and confirmation | The email's button always ends at the request, or says why not | group `invitation`, `stranger` | `facb8e0` |
| 3 | done | An invitation could not be sent again; an unsent one looked sent | "Resend" once a day; "Email not sent" and "Try again" | group `invitation` | `d072553` |
| 4 | done | An agency could not open a new vendor's attachment; several upload buttons kept nothing | Every file opens for who may read it, and nobody else (section 4) | group `files` | `d6916aa` |
| 5 | done | Files over 4 MB failed after a wait, with no reason | Up to 25 MB, or a sentence before sending. Logos stay at 4 MB | group `files` | `ab297a5`, `61e7167` |
| 6 | done | A guest did not learn who asked, by when, or the outcome | All of it on one page, and an email with the answer | group `guest` | `ced5d2a` |
| 7 | done | Sign-up asked for unused things and explained errors badly | Short form, problems beside the field, "send the email again" | 5 browser tests | `f8870e7` |
| 8 | done | A new agency met a wall that did not explain itself; approval took several steps | The truth about waiting; you approve once, on a plan, and they are emailed | group `access` | `45e49be` |
| 9 | done | Empty pages without a next step | Every page says what it is for and what to do next | group `start` | `1e179e1` |
| 10 | done | Several names for one thing, unexplained abbreviations | One plain name each (section 4) | read on screen, smoke | `fa4481f` |
| 11 | done | Database messages, silence, or two bids from two clicks | A sentence that says what was saved; a second click does nothing | group `twice`, a new guard | `efa043c` |
| 12 | done | The agency menu covered a phone; four email switches did nothing | Menu behind a button; one email switch that works | photographs | `e0228a0` |
| 13 | done | Promises the product does not keep | Only what it does (section 4). Support tiers are kept, and only you can confirm those | read line by line | `1eb2357` |
| 14 | done | Emails without the company name, not answerable, greeting an address | Company named, answerable, plain text part, right button (section 4) | group `mail` | `3e3694d` |
| 15 | partly | Refused emails, crashes and contact messages were seen by nobody | They reach your error reports, and contact messages have a page at `/admin/messages`. Missing: errors the code catches itself are only in the server log, and "handled" cannot be marked without a migration | group `reports` | `90c52ce`, `070a269` |
| 16 | done | Mailbox scan was offered where it cannot connect | Offered only where it can; otherwise a spreadsheet. The colleague answer is in section 3 | `stranger.side.colleague` | `4e3ab5c` |
| 17 | done | The two-step page was a dead end after losing a phone | A way to write to you, and you can remove the factor. See also section 9 | `access.two-step` | `3375fb8` |
| 18 | done | Nothing written | Four drafts in `docs/`: `data-removal.md`, `privacy-page-changes.md`, `first-agency-welcome.md`, `running-ligament.md` | for you to read | `3a0c66c` |
| 19 | done | No test without prepared accounts | `pnpm scenario:stranger`, 21 checks | section 3 | `edf3231` |
| 20 | done | See the list below | 59 pages photographed as each side at 1280 and 390 wide. I looked at every page at one width at least, most of them at 1280 only; an automatic check looked for sideways scrolling at both | photographs, retaken after most fixes | `3a7e367` |
| 21 | done | See section 5 | Small moments fixed, the rest listed | `stranger`, email tests | `beaf641` |

**What item 20 found.** A vendor who was invited but not yet connected read "A lead agency" instead of the name.
The owner of a company was told to ask an owner to change the plan. Finished projects said "Active". Three pages
did not fit a phone. Pages said "none" while still loading. The guest page kept asking for a bid after the
decision. All fixed.

## 2. Can main take a part alone?

| Part | Last commit | Alone? |
| --- | --- | --- |
| 1 | `ced5d2a` | Yes. One late follow-up to item 1, `fbc5be8`, sits inside Part 2 |
| 2 | `e0228a0` | With Part 1. Take items 7 and 8 together |
| 3 | `3a0c66c` | With Parts 1 and 2 |
| 4 | `beaf641` | With all before it. I recommend the whole branch: the last full check ran on the whole |

In the four places another branch may touch (home page, project messages, agreements, assignments) the change is
114 lines added and 128 removed. Expect small conflicts there with vendor invoices.

## 3. The stranger scenario

Last alone in run `scn2026122419ca35`: 20 passed, 0 failed, 0 not run, 1 for information (the colleague).

Nobody is prepared. The main path, all passing: the agency signs up; meets the wall (18 paid requests refused in
words); is approved on a plan; adds a client, project, brief and budget; sends a request to a new address, to an
address with an account, and by guest link; all three open it and bid with a file; the agency reads and compares;
awards one and declines two; sends a document; hears a problem and the end of the work; records a payment, which
the vendor confirms; closes the project. After every step the scenario compares who was emailed with who should
have been, and looks for anyone else's data on each page.

Side paths, all passing: opened with another address; another browser and a link used twice; expired; withdrawn and
closed; sent again; two agencies at once; a file too large and two clicks.

Three things are done for it that a person would do otherwise: the confirmation link comes from the sign-in
service, one person is made administrator, and dates are moved to make links old.

**Colleague invitations: not ready to turn on.** Inviting, joining and working together all pass. But a member may
do everything an owner may, except invite: reopen a closed project, change a payment. Nobody can be removed or
given another role. A newcomer must also create a second company of their own on the way.

**Full smoke.** Before: 111 passed, 0 failed, 0 not run. After: 142 passed, 0 failed, 0 not run (`scn20261224c5d118`). The run
just before had 139 passed and 3 failed: `twice.invite-to-documents`, `reports.email-refused` and `reports.contact`.
The development server had restarted itself for lack of memory, after hours of photographs, and answered nothing. On
a fresh server all three pass.

Other checks: 6 guards and 52 test files pass, `pnpm build` and `tsc` pass.

## 4. The tables you asked for

**Files (item 4).** Every "yes" and "no" is a passed check.

| File | May open it | May not |
| --- | --- | --- |
| Vendor's bid attachment | the agency and a colleague there, the vendor | another agency, another vendor, anyone signed out |
| Guest's bid attachment | the guest, also after making an account; the agency | another guest, another agency, another vendor |
| File uploaded but left out of the bid | nobody at the agency | the agency |
| Reference file on a guest request | that guest | another guest. A file of another agency, named in the request, stays shut |
| Onboarding document | the vendor it was sent to | another vendor |
| Client or library document | the agency and a colleague | another agency |
| Certificate of insurance | the vendor who uploaded it | another vendor, any agency |
| Vendor's invoice, waiting, withdrawn, returned or accepted | the vendor, the project's agency and a colleague there | another vendor, another agency, anyone signed out |

Vendors who answer in an account do not see reference files yet. That needs a migration; the page says so.

**Words (item 10).**

| Before | Now |
| --- | --- |
| Lightning RFP, Magic Link | guest link, "Send by guest link" |
| Discovered | Not invited yet |
| HQ | Overview |
| Master RFP, master brief | full request (in the library: Full Brief) |
| MSA | services agreement |
| COI | certificate of insurance |
| SOW | statement of work |
| to broadcast | to send |
| partner, when a vendor is meant | vendor |
| Default NDA URL | non-disclosure agreement (NDA) link |

RFP and NDA stay, spelled out on first use. The six step names, addresses, stored values and AI instructions are
unchanged.

**Sentences removed or changed (item 13).**

| Page | Gone | Instead |
| --- | --- | --- |
| Home | "Get discovered" stage, "5 stages" | your six steps |
| Home | "importing contacts from email", "Scan your email ... No manual data entry." | adding vendors by hand or from a spreadsheet |
| Home | "Live for 72 hours, tracked end to end", "the best value in seconds", "Your track record is your reputation.", "send your first RFP in under 10 minutes" | removed |
| Home | "Q2 · 2026", footer links "AI Engine" and "Payments" | removed |
| Home | "Launch Lead Agency Portal" | "Start as a lead agency" |
| Pricing | "Most Popular", "Unlimited user seats", "Gmail and Outlook email import", "White-label infrastructure", "API access", "Custom integrations" | removed |
| Pricing | "Unlock full platform access...", "Upgrades take effect immediately. Downgrades take effect at the end of your current billing period." | a person changes your plan |
| Pricing | "becomes a reusable template", "curated pool of vetted vendors", "searchable record", "strongest value in seconds" | removed |
| Pricing | Savings section, "pays for itself more than twice over" | "An example of the savings", with its assumption |
| Questions | scores seen by every agency, public profile address, "increases your odds", "No setup fee", "track acknowledgment", the strong security claim | only your company sees scores; no public address yet; the rest softened or removed |
| Contact | plans Core, Studio, Network; "within 1 business day" | Starter, Professional, Enterprise; "normally" |

Kept, because only you know: email, priority and dedicated support, success manager, enterprise onboarding.

**Emails (item 14).** All come from Ligament, are answered to hello@withligament.com and have a plain text part. "The agency" and "the vendor" mean the people
there who receive notifications. The
sign-up confirmation and password emails are sent by the sign-in service and are not in this table.

| When | To | Subject | Button | Leads to |
| --- | --- | --- | --- | --- |
| Somebody signs up | administrators | New agency waiting for approval: (company), or New vendor on Ligament: (company) | Review and approve (agency only) | approval page |
| Access given | the agency | (company) can start on Ligament | Open your dashboard | dashboard |
| Access paused | the agency | Access to Ligament is paused for (company) | Write to us | an email to us |
| Request sent by address, or again | the address | (agency) is asking for your bid: (work); "Reminder:" when again | Open the request | the request, by way of sign-up or sign-in |
| Request to a vendor in the pool | that vendor | New RFP from (agency): (work) | View RFPs | the request |
| Guest link sent, or again | the guest | (agency) invited you to bid on (project) | View Brief & Submit Bid | guest page |
| Guest bids | the guest | Your bid has been submitted: (project) | a link to make a profile | sign-up |
| Bid sent or changed | the agency; copy to us from a vendor's account | (vendor) submitted, or updated, a bid | View Bid in Bid Management | bids |
| First guest bid | the agency | (vendor) was added to your vendor pool | View Vendor Pool | pool |
| Feedback on a bid | the vendor; copy to us | Feedback received on your bid for (work) | Read the feedback | the bid |
| Bid declined | the vendor; copy to us | Update on your bid for (work) | Open your bid | the bid |
| Bid awarded | the vendor; copy to us | You've been awarded (work) - (project) | Open the project, or Create your free account for a guest | project, or sign-up |
| Request closed or withdrawn | whoever was asked | (agency) has closed the RFP for (work), or Update on (work) | View this request | the request, or a page saying it closed |
| Vendor says the NDA is signed | the agency | (vendor) has signed the NDA for (work) | Confirm NDA | pool |
| NDA confirmed | the vendor | Your NDA has been confirmed | View RFP | requests |
| Services agreement recorded | the vendor | (agency) has recorded your signed services agreement | View Partnership | vendor dashboard |
| Vendor invited, again, or back | the vendor | (agency) has invited, or re-invited, you | View or Accept Invitation, or Create your account | invitations, or sign-up |
| Invitation answered | the agency | (vendor) accepted, or declined | View Vendor, or View Vendor Pool | pool |
| Relationship ended or paused | the vendor | Your partnership with (agency) has ended, or is paused | none | |
| Onboarding documents sent | the vendor | Your onboarding documents are ready - (project) | View Documents | onboarding |
| Older package route | the vendor | Your onboarding package is ready - (project) | View Onboarding Package | onboarding |
| Status update | the agency | (vendor) submitted a status update on (project) | Review Update | dashboard |
| Agency marks it reviewed | the vendor | Your status update on (project) has been reviewed | View Project | projects |
| Project message | the other company | New message on (project) | View Message | the message |
| Agreement seen, signed, declined | the other company | (company) viewed, signed or declined the agreement | View Agreement | the agreement |
| Older direct assignment | vendor or agency | New RFP from (agency), a reply, or You've been awarded (project) | View RFP, View Assignment, View Award | requests, bids, projects |
| Colleague invited (switch off) | the colleague | You have been invited to join (company) on Ligament | Create Your Account, or View Invitation | the invitation |
| Contact form | hello@withligament.com | New Contact: (name) | none; replying answers the writer | |

Nobody is emailed when a payment is recorded or marked paid, or when a project closes.

## 5. What a current user will notice

Best: attachments open; files up to 25 MB; the phone works; a request opens on the request, with "Write your bid";
sent guest links are listed and expired ones can be sent again.

Worst: familiar words changed (guest link, services agreement); the home and pricing pages promise less; the four
email switches became one; buttons that kept nothing are gone from the vendor's profile and legal pages.

**Where a first-time person would still hesitate (item 21), not fixed:**

- A guest link dies after 72 hours, although the email may name a date two weeks away.
- The vendor's "Payments" menu opens "Delivery & Projects". Payments are there, one click deeper.
- A finished project still counts as active until its end date, in the client list's filter and the vendor's dashboard.
- "Open RFPs: 1" on the agency's dashboard counts projects, beside a page that says nine requests.
- "Open RFPs" for a vendor also lists requests already won or lost.
- The guest-link page asks for project and client again, unless you press "Use Selected Project".
- A new vendor profile already says "Video Production" and "Solo" before anyone chose it.
- "Release budget to this line's vendors", "Client hidden" and "Partnership context" need a second reading.
- Sign-up says when an address already has an account, so anyone can test an address.
- An invited address that never opened its request is not told when the work goes to somebody else.

## 6. Choices made for you

| Choice | To reverse |
| --- | --- |
| Every email is answered to Ligament, not to the other company | the reply address in `lib/email.ts` |
| An emailed invitation can be sent again once a day, and works 30 days | `d072553` |
| Files up to 25 MB, logos 4 MB | the limits in `lib/upload-rules.ts` |
| Approving an agency asks for a plan | `45e49be`, with `f8870e7` |
| Mailbox scan is hidden where its keys are missing | set the keys |
| A new request opens on its text, not its status | the default tab in `app/partner/rfps/[id]/page.tsx` |
| The bid date in an email is left out once it has passed | `deadlineSentence` in `lib/email.ts` |
| The unlinked cash flow page and an unused payments screen stay | delete them when invoices are in |

`package.json` gained one command, `scenario:stranger`. No package was added.

## 7. Decisions only you can make

1. **Close the plan gap with a small migration.** Any member of an agency can change their own plan from the
   browser, because the usage table lets members write. Recommendation: yes, before the first paying agency.
2. **Let a guest link live until the bid date.** Recommendation: yes, with 72 hours as the minimum.
3. **Stop copying bids and decisions to hello@withligament.com.** Every bid sent from an account, and every award,
   decline and piece of feedback, arrives there. Recommendation: stop, or say so on the privacy page.
4. **Colleague invitations.** Recommendation: keep off until roles are enforced and a person can be removed.
5. **Should a completed project leave the active counts at once?** Your rule today uses the end date.
   Recommendation: yes, as you already decided for cancelled ones.

## 8. Live checks, most important first

1. Sign up as a new agency with an address you never used. Confirm from the email. You should land on "waiting".
2. Open the notice you receive, approve it on a plan, and check that the agency's email arrives.
3. As that agency, send a request to an address without an account. Open it on a phone, sign up, and bid with a file.
4. As the agency, open that file.
5. Send a guest link to another address, bid, then award it. Read each email as it arrives.
6. Press "Forgot password", and open the email on another device.
7. Send the contact form, then find it at `/admin/messages`.
8. Read the pricing page, and confirm the support promises.

## 9. Not tested, and least sure of

- **Real email.** All email was captured, never sent. The confirmation email's real link has another form than the
  one the scenario opens. Opening it, or a password reset, in another browser may fail until the sign-in service's
  email templates change. That is why it is live check 1 and 6.
- **AI.** Switched to a stand-in. What it writes was not looked at.
- **Two-step sign-in.** The login page asks for the code, but the server does not insist: with the right password,
  skipping that page and opening a portal address worked. No screen turns two-step sign-in on. Do not promise it.
- **Real phones.** Pages were seen at a phone's width in Chrome, not on a phone or in Safari.
- **Migration 130.** `SCENARIO_EXPECT_130=yes` was refused by this shell. The check for it ran and passed anyway.
- **Vendor invoices.** I did not read that branch, so conflicts are a guess.
- **Two guest links to one address at the same instant.** The second could replace the first. Staging lacks the
  index that would show it.
- `test-results/`, one 45-byte file of the browser tests, stays untracked: deleting was refused. Remove it by hand.
- **Left behind on staging:** nothing of mine. Every run was cleaned by its id, with proof. Run `scn20261222bbfba5`
  was not touched.
