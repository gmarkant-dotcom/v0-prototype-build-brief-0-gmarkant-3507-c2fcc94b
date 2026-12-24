# The scenario tool

One scenario, defined once in `scripts/scenario/scenario.ts`, does three jobs: it **creates** a
complete test project at a chosen stage, **traces** what each stage writes, and **smoke tests** the
same run with assertions. Because all three run the same steps, they cannot drift apart.

Every step goes through the app's own routes, signed in as a real test user with a password, so
guards, notifications and activity events all run. The service role (the database master key) is
used only to create the test accounts, to read for the trace and the checks, and to clean up.

Not an engineer? Use `docs/scenario-owner-guide.md`. One exception to "every step goes through a
route": expertise tags have no route, so the tool writes them as the app does, from the user's own
database session.

Setup, once: `docs/staging-setup.md`. The tool refuses to start unless `SCENARIO_TARGET=staging`
and the Supabase project is on your staging allow-list; production (`jtoyptxaqjcwquuhdewr`,
`withligament.com`) is refused before any network call.

## Who is in the scenario

Agency A (an admin and a colleague who joins through the invitation flow), agency B, vendor 1 and
vendor 2. All fictional: Harbor Pine Creative, Lantern Hill Studio, Copperline Production, Bluebird
Post; client Larkspur Home Goods. Each run makes five new accounts whose organization id differs
from their user id. A smoke run that reaches `delivery` makes two more vendors, for the check on
look-alike addresses.

## The stages

| Stage | What happens |
|---|---|
| `draft` | Colleague joins A; A and B invite the vendors, who accept; A writes a private note and an expertise tag; A and B each create a client and a project; A adds a budget line |
| `broadcast` | A sends the RFP (request for proposal) to both vendors, client hidden, budget not released; both vendors open it |
| `bids` | Both vendors bid; A's colleague reviews; A shortlists vendor 1 |
| `awarded` | A awards vendor 1 and records a payment milestone |
| `onboarding` | A sends onboarding and uploads a project document |
| `delivery` | Vendor 1 posts two status updates: at risk at 40%, then on track at 65% |

## The commands

Start the app against staging first, in its own terminal. It captures every email (nothing is
sent) and stubs AI (artificial intelligence) calls unless you add `--with-ai`:

```bash
pnpm scenario:serve
```

**`pnpm scenario:create --stage <stage>`** builds a fresh project up to and including that stage
and prints the run id. Sign in as any actor with the email and password in
`.scenario/runs/<run id>/` to look around.

**`pnpm scenario:trace [--stage <stage>]`** runs the same steps and, after each stage, prints every
table that changed, how many rows were added or updated, and which actor's own session can see
each row (`agencyAdmin:yes vendor2:no ...`). Saved to `.scenario/runs/<run id>/trace.txt`.

**`pnpm scenario:smoke [--stage <stage>]`** runs the same steps and checks, per stage, that the
expected rows, notifications, activity events and captured emails exist, and that:

- vendor 1 cannot read vendor 2's bid, the budget, the private note or the hidden client name;
- agency B cannot read or write anything of agency A's;
- a vendor cannot award its own bid or attach itself to another agency's project;
- a vendor gets a project only after an award, only through `vendor_awarded_projects()`, and never
  the master budget, the description or the client record (migration 126);
- a vendor cannot edit a posted status, pose as the agency, or forge activity feed entries
  (migrations 122 and 124);
- the latest status update is the status, and only it raises an alert;
- each email about the other company reaches every person there once per event, and no email reaches
  a person outside the two companies it is about;
- a vendor's invoice is in no total until a person at the agency accepts it, two colleagues accepting at
  once make one ledger entry, and nobody else can send, read, accept or change it (migration 129,
  `scripts/scenario/invoice-checks.ts`; NOT RUN before it is applied);
- a document cannot be downloaded or deleted by someone outside its project (NOT RUN without a
  staging Blob store; the check on the document row itself always runs);
- at the last stage (`security-checks.ts`): two extra vendors whose addresses differ at one character,
  one with an underscore, each see only their own request and bid; a mailbox connection is accepted
  only from the person and browser that started it; a sign-in link only leads to a page of this site;
  and each vendor on a shared project opens only files shared with its company or uploaded by it;
- a company that has not paid cannot create a partnership directly in the database (migration 130).
  NOT RUN until 130 is on staging. After that, run with `SCENARIO_EXPECT_130=yes`, so that a missing
  or broken 130 is a FAIL instead.

It exits 1 on any failure. Failures caused by a known, unfixed defect stay failing on purpose and
are listed separately with the finding they come from. Where an attack succeeds, the tool repairs
what it changed (service role) and records the repair in the run record. Results:
`.scenario/runs/<run id>/smoke.json`.

**`pnpm scenario:clean [--run <run id>]`** removes one run's accounts, organizations, rows and
files, found by the ids that run recorded, never by name. Without `--run` it cleans the latest run.
It refuses if the run was made against a different Supabase project. It counts and compares every row
of every table before and after, and fails unless only this run's rows went, every other row is
unchanged, and nothing left mentions the run. Do not run another scenario command at the same time.

**`pnpm scenario:count`** (read-only) prints how many rows every table holds.

**`pnpm scenario:show`** (no network) lists the runs still on staging, the sign-in addresses and the
file that holds the passwords.

`smoke --only <group>` sets up the first stage and runs that one group of checks, at the same time. The
groups are `ONLY_GROUPS` in `scripts/scenario/scenario.ts`:

| Group | What it proves |
| --- | --- |
| `invitation` | the button in a request email leads everybody to the right place |
| `files` | who may open each kind of file, and who may not |
| `guest` | a vendor without an account: what they are told, and what the agency is told of them |
| `access` | waiting, approval, pause, and two-step sign-in |
| `start` | every page opens for a company with nothing in it |
| `twice` | two clicks at the same moment never do something twice |
| `mail` | how every email reads |
| `reports` | a refused email and a contact message are seen by somebody at Ligament |

One more group, `invoice` (`LATE_GROUPS`), needs awarded work first. It sets up every stage, then runs the invoice
checks one after another, because each leaves something for the next.

**`pnpm scenario:stranger`** (the same as `smoke --only stranger`) is a scenario of its own. Nobody is prepared for
it: an agency and its vendors sign up, the agency meets the wall, is approved, and gets to a paid and closed
project, with one invoice sent and accepted on the way, through the app's routes and the buttons in the captured emails. After every step it compares who
was emailed with who should have been, and looks for anything on the other people's pages that is not theirs.
Then come the side paths: another address, a second browser, a link used twice, expired, withdrawn, a
request nobody opened that went to somebody else, sent again, two agencies, a file too large, two clicks, and a colleague. It stops at once if a company in it has
the id of its founder, because that hides the faults new customers meet. Three things are done for it, each
written into the run record: the confirmation link comes from the authentication service instead of its email,
one fictional person is made administrator, and for an old link a date is moved. Run it after any change to
sign-up, invitations, bids or emails.

`create`, `trace` and `smoke` can run side by side: each makes its own accounts.

## The browser pass

Ten Playwright tests for what only a browser proves: both portals load, the main navigation of
each has no console errors or 5xx responses, a narrow window, cancelling a project, the guest-link form, a new
vendor profile, the client name tag, and an award clicked in the
browser reaching vendor 1. Each role signs in once and the session is reused.

```bash
pnpm scenario:create --stage bids
pnpm scenario:browser
```

Three more projects of the same configuration: `sign-up` (the form, with the authentication service played
by the test), `look` and `tour` (photographs of the pages listed in `.scenario/tour.json`, at 1280 and 390
pixels wide, saved in `.scenario/browser/tour/`, for a person to look at).

## Email rules

Test accounts get addresses like `qa+<run id>-vendor1@example.com`, built from
`SCENARIO_TEST_EMAIL_BASE`, and every one must match `SCENARIO_EMAIL_ALLOW` or the run does not
start. Any email the app tries to send to an address on neither list stops the run. Contact messages
go to `hello@withligament.com`; it belongs in `SCENARIO_EMAIL_CAPTURE_ONLY` (kept in the captured copy,
never sent to). Nothing about a bid or a decision may go there.

The server also plays the collector of error reports, on its own port plus 40000, so that nothing is
reported to the real one. What the app would have reported is in `.scenario/capture/reports.jsonl`.

## Files

`scripts/scenario/`: `scenario.ts` (the definition), `stranger.ts` (the stranger), `runner.ts`, `trace.ts`, `clean.ts`,
`safety.ts` (the target gate), `server-preload.cjs` (email capture and AI stub inside the app
server), `browser/` (Playwright). Offline tests: `pnpm scenario:test`.
