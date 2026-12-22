# The scenario tool

One scenario, defined once in `scripts/scenario/scenario.ts`, does three jobs: it **creates** a
complete test project at a chosen stage, **traces** what each stage writes, and **smoke tests** the
same run with assertions. Because all three run the same steps, they cannot drift apart.

Every step goes through the app's own routes, signed in as a real test user with a password, so
guards, notifications and activity events all run. The service role (the database master key) is
used only to create the test accounts, to read for the trace and the checks, and to clean up.

Setup, once: `docs/staging-setup.md`. The tool refuses to start unless `SCENARIO_TARGET=staging`
and the Supabase project is on your staging allow-list; production (`jtoyptxaqjcwquuhdewr`,
`withligament.com`) is refused before any network call.

## Who is in the scenario

Agency A (an admin and a colleague who joins through the invitation flow), agency B, vendor 1 and
vendor 2. All fictional: Harbor Pine Creative, Lantern Hill Studio, Copperline Production, Bluebird
Post; client Larkspur Home Goods. Each run makes five new accounts whose organization id differs
from their user id.

## The stages

| Stage | What happens |
|---|---|
| `draft` | Colleague joins A; A and B invite the vendors, who accept; A writes a private note; A and B each create a client and a project; A adds a budget line |
| `broadcast` | A sends the RFP (request for proposal) to both vendors, client hidden, budget not released; both vendors open it |
| `bids` | Both vendors bid; A's colleague reviews; A shortlists vendor 1 |
| `awarded` | A awards vendor 1 and records a payment milestone |
| `onboarding` | A sends onboarding and uploads a project document |
| `delivery` | Vendor 1 posts a status update |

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
- a document cannot be downloaded or deleted by someone outside its project.

It exits 1 on any failure. Failures caused by a known, unfixed defect stay failing on purpose and
are listed separately with the finding they come from. Where an attack succeeds, the tool repairs
what it changed (service role) and records the repair in the run record. Results:
`.scenario/runs/<run id>/smoke.json`.

**`pnpm scenario:clean [--run <run id>]`** removes one run's accounts, organizations, rows and
files, found by the ids that run recorded, never by name. Without `--run` it cleans the latest run.
It refuses if the run was made against a different Supabase project.

## The browser pass

Seven Playwright tests for what only a browser proves: both portals load, the main navigation of
each has no console errors or 5xx responses, the client name tag, and an award clicked in the
browser reaching vendor 1. Each role signs in once and the session is reused.

```bash
pnpm scenario:create --stage bids
pnpm scenario:browser
```

## Email rules

Test accounts get addresses like `qa+<run id>-vendor1@example.com`, built from
`SCENARIO_TEST_EMAIL_BASE`, and every one must match `SCENARIO_EMAIL_ALLOW` or the run does not
start. Any email the app tries to send to an address on neither list stops the run. The app copies
`hello@withligament.com` on bid, shortlist and award emails; until you list it in
`SCENARIO_EMAIL_CAPTURE_ONLY` (kept in the captured copy, never sent to), the run stops at `bids`.

## Files

`scripts/scenario/`: `scenario.ts` (the definition), `runner.ts`, `trace.ts`, `clean.ts`,
`safety.ts` (the target gate), `server-preload.cjs` (email capture and AI stub inside the app
server), `browser/` (Playwright). Offline tests: `pnpm scenario:test`.
