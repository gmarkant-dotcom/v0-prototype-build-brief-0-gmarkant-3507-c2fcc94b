# Vendor expertise: report (migration 125)

Branch `feat/vendor-expertise`, from `main` at `c2ce27f`. Authored 2026-11-06 in an unattended run.
**Migration 125 is authored, NOT applied, and its pre-apply test has NOT been run** (no Postgres, no
credentials here). Nothing was pushed or merged. Browser test script:
`docs/test-script-vendor-expertise.md`.

> **UPDATED 2026-12-22 (`release/expertise`). This note supersedes the text below where they differ.**
> The owner ruled on D1, D2 and D4: tags are private to each agency; a vendor can have several; any member
> adds tags and puts them on or takes them off a vendor; only owners and admins rename, merge or delete
> one; the filter covers Active, Invited and Discovered. 125 already matched. Changed in the code:
> - the filter narrows all three columns (it narrowed Active only);
> - owners and admins can delete a tag no vendor has (there was no way to);
> - the browser cache key names the user, so tags do not outlive a sign out;
> - a save skips a tag the vendor already has, and lists over 1000 rows load whole.
>
> 122, 126, 123 and 127 are applied, so 125 takes the public policies from 160 to 167, not 161 to 168.
> 125 is still not applied. Line numbers below are from 2026-11-06 and have moved.

> **UPDATED 2026-12-22 (`fix/expertise-visible`). The owner could not find the feature.** All of it stays
> hidden until 125 is applied.
> - Pool: the Expertise row always shows and says where to add a first term; every card has an outlined
>   Add expertise or Edit expertise button; the header buttons wrap below the title when space is short.
> - Vendor profile (`/agency/pool/[partnerId]`): a private Expertise section below Capabilities & Bio. It
>   finds the pool row by the acting organization (`findLedPartnershipId`), not by the id the profile API
>   returns, which can belong to another of the caller's organizations. No such row, no section.
> - Both pages use one browser cache entry, so in one tab a change on either shows on the other. A second
>   open tab updates when it is reloaded.
> - Vendor exposure (security list item 11): `components/vendor-expertise.tsx` is imported only by the two
>   agency pages, and no API route names the two tables.

Owner request (2026-11-06): on `/agency/pool`, an "Expertise" filter row directly after Designations.
Expertise is free text written by whoever adds or edits a vendor ("theatrical lighting"). The first time
a term is entered it is typed; from then on it is an option in the filter and in the add or edit vendor
picker. Near-duplicates are caught while typing.

**Built on the recommended answers. Owner confirmation is required before merge** (section 8):
R1 each lead agency has its own PRIVATE vocabulary, never shared and never visible to vendors; R2 a
vendor can carry several tags; R3 any agency member can add a tag, renaming and merging are limited to
organization admins.

## 1. Commits

| Commit | What |
|---|---|
| `25eebc2` | Migration 125, its down file and its pre-apply test |
| `85f318b` | `lib/vendor-expertise.ts` (normalization, near-duplicates, filter rule) and its plain assertion test |
| `dbbe965` | The pool filter row, the picker in Add vendor, the per-card Expertise editor, admin rename and merge |
| (this commit) | This report and the browser test script |

## 2. Step 0 (read only; line numbers are `main` at `c2ce27f`)

**a. What a pool row is, and which column the filter applies to.** Every pool row is a `partnerships`
row: the `Partnership` type (`app/agency/pool/page.tsx:61-107`) is mapped from one
`GET /api/partnerships` call (`:554-586`). Which of the three columns a row sits in is decided only by
`partnershipPoolColumn()` (`lib/partnership-state.ts`, cited at `page.tsx:61-64`): Active vendors
(`:1169-1188`), Invited (`:1344-1347`), Discovered (`:1351-1354`). All three are partnerships of the
caller's lead organization (`partnerships.lead_org_id`, 079 policies at
`supabase/migrations/079_organizations.sql:1464-1478`), and there is one partnership per agency and
vendor pair (084). **So a tag on a pool row is a tag on `(partnership_id)`, and the agency that owns it is
the partnership's `lead_org_id`: a per-agency tag is unambiguous. Stop condition S1 does not apply.**

Designations narrow **Active vendors only**: they are tested in `filteredNetworkRows`
(`page.tsx:1259-1266` demo, `:1281-1288` production), while Invited and Discovered depend on the search
box alone (`:1367-1375`), and the page says so (`:1859-1861`, "Filters narrow Active vendors. Search
narrows all three columns."). **The Expertise filter matches that: it narrows Active vendors.** Tags
themselves can be put on a row in any column (section 5). See section 8, decision D2.

**b. How Designations are stored, filtered and edited.** They are the VENDOR's self-declaration, in
`profiles.business_criteria` jsonb (migration 060, shape in `lib/business-criteria.ts`). The pool reads
them in its one `profiles` `.in()` query (`page.tsx:615-618`), keeps them as `partnerBusinessCriteria`
(`:642`), and filters with `businessCriteriaHoldsMatchesSelection()` (`lib/business-criteria.ts:296-308`):
a vendor must hold EVERY selected designation. The chip row is a fixed list, `DESIGNATION_KEYS`
(`page.tsx:1682-1703`). The vendor edits them on `app/partner/legal/page.tsx` (read `:144`, write
`:224`); the agency cannot. Expertise differs on two counts the request requires: the agency writes it,
and the vocabulary grows as it is typed. It copies the filter rule (every selected tag) and the chip
markup.

**c. How organization admin is determined.** `org_members.role IN ('owner', 'admin')`
(`079_organizations.sql:257` the CHECK, `:466-482` `current_user_admin_org_ids()`). In the browser,
`loadOrgRole()` (`lib/capabilities.ts:288-306`) reads the same row; the team roster gates its invite
control on it (`app/agency/settings/team/team-roster-client.tsx:256`, `:368`). This is NOT
`profiles.is_admin`, which is Ligament staff (`lib/capabilities.ts:318-320`). The paid lead agency gate
is `current_user_entitled_lead_org_ids()` (`118_rfp_records.sql:390-428`): the caller's ACTING
organization, when it `is_lead_agency AND is_paid`.

**d. The pool's existing queries.** On load: `GET /api/partnerships` (`page.tsx:556`) and one
`profiles` `.in()` for every claimed vendor at once (`:615-618`); `?include=removed` (`:527`);
`partner_access_requests` (`:779-802`); `/api/agency/pool/client-history` (`:507`);
`/api/agency/pool/colleague-connections` (`:451`); `/api/agency/utilization` (`:488`). None is per
vendor. **Expertise adds, per page load, the vocabulary and every assignment of the organization (two
queries) and one `org_members` role read, after the acting organization is resolved**
(`lib/vendor-expertise-client.ts:48-90`). No per-vendor call. Add vendor adds one `partnerships` lookup
by email per vendor added (`page.tsx:1178-1190`).

**Stop conditions: none hit.** S1 above. S2: no do-not-edit file was needed or changed (section 7,
item 15).

## 3. Data model and RLS

```
vendor_expertise_tags                     vendor_expertise_assignments
  id               uuid PK                  partnership_id uuid  -> partnerships(id) ON DELETE CASCADE
  lead_org_id      uuid -> organizations    tag_id         uuid  } -> vendor_expertise_tags(id, lead_org_id)
  label            text  trimmed, 1-60      lead_org_id    uuid  }    (composite: same organization)
  normalized_label text  GENERATED          created_by     uuid  default auth.uid()
  created_by       uuid  default auth.uid() created_at     timestamptz
  created_at       timestamptz              PK (partnership_id, tag_id)
  UNIQUE (lead_org_id, normalized_label)
  UNIQUE (id, lead_org_id)
```

- **Normalization** (`public.vendor_expertise_normalize`, `125:192-213`; `lib/vendor-expertise.ts`
  `normalizeExpertiseLabel`): ASCII A-Z lower-cased, every run of ASCII non-alphanumerics (space and
  punctuation) and U+00A0 replaced by one space, trimmed. Non-ASCII is kept as typed; the database uses
  `translate()`, not a locale, so both sides agree byte for byte. `normalized_label` is a generated
  column, never written by anyone.
- **Exact duplicates** are refused by `UNIQUE (lead_org_id, normalized_label)` (23505), on insert and on
  rename, in the same organization only (R1). The picker refuses them first and selects the existing tag.
- **Near-duplicates** are suggested, never enforced: whole-key or space-free edit distance (with
  transpositions; 0 edits up to 4 characters, 1 up to 8, 2 beyond), the same words in another order, or
  at least half the words shared including one of 4+ characters (`lib/vendor-expertise.ts`
  `findNearDuplicates`).
- **A tag in use cannot be deleted** (the assignment foreign key, 23503). Only the merge removes one, after
  moving every vendor to the target.

RLS, `TO authenticated` only, seven policies (`125:278-320`):

| Table | Command | Who |
|---|---|---|
| tags | SELECT, INSERT | `lead_org_id IN current_user_entitled_lead_org_ids()` (own paid lead agency, acting org) |
| tags | UPDATE (rename), DELETE | the same AND `lead_org_id IN current_user_admin_org_ids()` (R3) |
| assignments | SELECT, DELETE | own paid lead agency |
| assignments | INSERT | own paid lead agency AND the partnership's `lead_org_id` is the same (read under the caller's own 079 policy) |

No vendor policy and no anon policy: a vendor session reads nothing and writes nothing, its own pool row
included. Grants (`125:257-269`): REVOKE ALL from PUBLIC, anon, authenticated; authenticated gets tags
SELECT, DELETE, INSERT (lead_org_id, label), UPDATE (label); assignments SELECT, DELETE, INSERT
(partnership_id, tag_id, lead_org_id); no UPDATE on assignments. `id`, `created_by` and `created_at`
always take their defaults for a session. service_role ALL (no code path uses it for these tables).

`public.vendor_expertise_merge(source, target) RETURNS integer` (`125:325-383`): SECURITY INVOKER,
search_path pinned; runs every statement under the caller's own policies. Same tag twice 22023; a tag the
caller cannot see, or two of different organizations, P0002; a caller who is not an owner or admin of the
tag's organization 42501. Moves every vendor to the target (ON CONFLICT DO NOTHING), deletes the source's
assignments and the source, returns the number of vendors that newly gained the target. EXECUTE revoked
from PUBLIC and anon; granted to authenticated and service_role. Same for the normalization function.

## 4. Migration 125

Files: `supabase/migrations/125_vendor_expertise.sql`, `125_vendor_expertise_down.sql`,
`125_preapply_test.sql`. Style of 118-121: one `BEGIN;` and one `COMMIT;`, no TEMP tables, LG125
pre-flight inside the transaction (trusted path; 118's and 079's helpers exist; none of the four 125
objects exists; `partnerships.lead_org_id` and its agency SELECT policy exist), SECURITY INVOKER,
pinned `search_path`, no anon EXECUTE, a post-check that aborts the file.

| | Line |
|---|---|
| `BEGIN;` (migration) | 142 |
| `-- >>> 125 BODY START` (migration) | 143 |
| `-- <<< 125 BODY END` (migration) | 417 |
| **`COMMIT;` (migration)** | **418** |
| `BEGIN;` (test) | 110 |
| `-- >>> 125 BODY START` (test) | 553 |
| `-- <<< 125 BODY END` (test) | 827 |
| `ROLLBACK;` backstop (test) | 1075 |
| `BEGIN;` / `COMMIT;` (down) | 25 / 72 |

**Byte identity of the inlined body: machine-verified.** `grep -b` gives the START markers at byte 10307
(migration) and 33647 (test), END markers at 25367 and 48707: both bodies are 15060 bytes up to the END
marker. `cmp 125_vendor_expertise.sql 125_preapply_test.sql 10307 33647` reports the first difference at
char 15081, which is exactly past the 20-byte END marker line (`COMMIT;` against `        $m125$;`).

**Pre-apply test: 58 assertions expected** = 48 scenarios + 9 self-checks + M (the migration ran). Two
phases; before 125 every scenario expects MISSING, after 125 its result:

- A1-A6 own agency admin: read, create, tag a vendor, read, untag, rename (key recomputed);
- D1-D7 duplicates: exact and normalized duplicate refused 23505, rename onto an existing key 23505,
  punctuation-only and 61-character labels 23514, the same tag twice on a vendor 23505, the same label as
  ANOTHER agency accepted;
- M1-M7 member, not admin: read, create, tag, untag accepted; rename and delete match no row; merge 42501;
- G1-G6 merge: every vendor's tags kept (`b=2,a=0,tagA=0,c=1`), return value 1, merge into itself 22023,
  another agency's tag P0002, deleting a tag in use 23503, deleting an unused one accepted;
- X1-X10 another agency, read and write: X1-X7 the admin against another organization's tag, vendor row
  and vendor tag (0 rows or 42501 or 23503); X8-X10 a member of a second paid lead agency against o1;
- V1-V7 vendor: reads 0, its own pool row included; creates, tags 42501; rename and untag 0 rows; merge
  P0002 or 42501;
- Z1-Z5 anon: no read, no write, no EXECUTE on either function;
- S1 policy count N before and **N + 7** after (N = 161 today, if 122 to 124 have not moved it; the count is
  captured, not pinned); S2 no other policy changed; S3 the seven named policies TO authenticated and RLS
  on both tables; S4 the grants exactly; S5 both functions invoker, pinned, no anon or PUBLIC EXECUTE; S6
  no other grant changed; S7 the unique normalized label constraint; S8 125 writes no row (and no
  partnerships row changes); S9 the SQL normalization equals the TypeScript vectors.

**INCONCLUSIVE by design: X8, X9, X10** (NO SUBJECT: no member of a second paid lead agency on
production, the 105 and 118 C3 precedent). The same boundary is exercised from the other side by X1-X7.
The expected production first line is `SAFE TO APPLY 125 (3 INCONCLUSIVE BY DESIGN: X8, X9, X10).`

The non-admin member is synthesized: the M scenarios' setup inserts an `org_members` row (`role
'member'`) for a profile outside o1 and, if it has other memberships, sets its `active_org_id` to o1,
then rolls it back. A trigger on `org_members` or `profiles` this repository does not show would make M1
to M7 a TEST FAULT (INCONCLUSIVE, never PASS).

## 5. The UI

- **Data**: `lib/vendor-expertise-client.ts:48-90` `loadVendorExpertise()` (two queries, role read,
  deduplicated by id); `:109-133` create (a 23505 race returns the existing tag); `:140-177`
  `saveVendorExpertise()` (create queued labels, then insert and delete the difference); `:180-195`
  rename (a zero-row result is reported as "only an owner or admin", never as success); `:198-209`
  merge. A missing table (42P01, PGRST205, PGRST202, 42883) returns `available: false` silently.
- **Hook**: `components/vendor-expertise.tsx:42-49` `useVendorExpertise()`, one SWR entry for the page;
  `page.tsx:384`.
- **Filter row, directly after Designations**: `page.tsx:1785-1819` (Designations is `:1762-1783`;
  Insurance follows at `:1821`).
  Renders only when 125 is applied and the vocabulary has a term. Same chip markup; every selected tag
  must be carried (`lib/vendor-expertise.ts` `expertiseMatchesSelection`, applied at `page.tsx:1345`; demo
  rows excluded at `:1322`). A merged-away tag drops out of the selection (`activeExpertiseFilters`).
  "Rename or merge" shows for owners and admins only (`:1807-1814`). The empty-state predicate includes
  it (`:2025`).
- **Picker, type to create**: `components/vendor-expertise.tsx:84-253` `ExpertisePicker`: type-ahead over
  existing terms (`bg-popover` dropdown, it floats with no overlay of its own), Enter or Add queues a new
  term, an exact normalized duplicate selects the existing term instead ("already in your list. Press
  Enter to use it."), close matches show as "Did you mean ...?" buttons. Queued terms are created only
  when the vendor is saved; Cancel leaves no tag behind.
- **Add vendor**: the picker in the modal (`page.tsx:3473-3481`); saved after the row exists
  (`:1171-1196`). If the expertise save fails the vendor is kept and the page says what did not save.
- **Edit**: production pool rows had no Edit vendor flow (the existing Edit modal only ever edits demo
  fixtures, `page.tsx:1156-1157` and `:3199-3201` on `main`). Every card in all three columns now carries
  its chips and an "Expertise" / "Edit" control (`page.tsx:1500-1517`, used at `:2244`, `:2475`, `:2557`)
  that opens `ExpertiseEditDialog` (`components/vendor-expertise.tsx:256-329`; mounted `page.tsx:3233`).
- **Admin rename and merge**: `ExpertiseManageDialog` (`components/vendor-expertise.tsx:331-`; mounted
  `page.tsx:3240`, only when the caller is an owner or admin). Rename refuses an existing key and points to
  merge; close names suggest a merge. Merge names how many vendors move.
- **Before 125 is applied**: no row, no card control, no modal section, no console error.

## 6. Tests

- `npx -y tsx lib/vendor-expertise.test.ts`: **61 assertions, all pass** (normalization including the 8
  vectors shared with the SQL test's S9, label cleaning, edit distance, token overlap, duplicate and shape
  validation, near-duplicate suggestions, type-ahead search, the filter rule).
- `pnpm exec tsc --noEmit`: exit 0.
- `pnpm lint` (JSON, filtered to touched files): no message in any new file. `app/agency/pool/page.tsx`
  carries 5 errors and 2 warnings, every one on code this run did not touch (set-state-in-effect at
  `:404` and `:499`, the three loaders declared after use that the file's own comment at `:442-448`
  already counts, their exhaustive-deps warning, and an `<img>`). A lint baseline of `main` was not run.
- `125_preapply_test.sql`: NOT RUN (58 assertions expected, 3 INCONCLUSIVE by design).

## 7. Security review list

1. `125:278-320`: every policy goes through `current_user_entitled_lead_org_ids()`, so only the caller's
   ACTING organization, and only when it is a paid lead agency. No vendor, no anon policy.
2. `125:287-299`: rename and delete need entitled AND `current_user_admin_org_ids()`; an admin of a second
   organization cannot act on it while acting for the first.
3. `125:307-315`: the assignment insert reads `partnerships` under the caller's own policy (079, any
   membership); the outer entitled check pins it to the acting organization and the partnership's
   `lead_org_id` must equal the assignment's.
4. `125:245-246`: the composite foreign key makes a cross-organization tag impossible to attach. The FK
   check runs as the owner, but the caller's row must first pass its own WITH CHECK, so there is no oracle
   on another organization's tag ids.
5. `125:325-372`: the merge is SECURITY INVOKER; it adds no privilege. P0002 versus 42501 distinguishes
   "cannot see" from "not admin" only for tags the caller can already read.
6. `125:257-269`: column grants force `created_by` and `id` to their defaults; `normalized_label` is
   generated; no UPDATE on assignments; anon has nothing.
7. `125:192-213`: the normalization function is pure and executable by authenticated and service_role
   only.
8. `125:268-269`, `:383`: service_role ALL and EXECUTE; no code path in this branch uses service_role for
   these tables (grep: the only users are the five files below, all browser-session).
9. `lib/vendor-expertise-client.ts:53-59`: the organization id comes from `resolveActingOrgId()`, never
   from a parameter; the `lead_org_id` filters are for efficiency, RLS is the authority.
10. `page.tsx:1178-1190`: the Add vendor read-back is a browser-session read of the caller's own
    partnerships, filtered by organization, email and not removed.
11. Vendor exposure: `vendor_expertise` appears only in `app/agency/pool/page.tsx`,
    `components/vendor-expertise.tsx`, `lib/vendor-expertise*.ts`. No partner route, no API route, no email.
12. Rendering: labels are React text only; no `dangerouslySetInnerHTML`.
13. Dual-role users: the helper uses the acting organization; switching to a vendor organization shows no
    expertise.
14. Cascades: deleting an organization removes its tags and assignments; deleting a partnership removes its
    assignments; removing a vendor (status `removed`) keeps its tags (it leaves the pool view).
15. Do-not-edit list: `git diff --stat main` touches only `app/agency/pool/page.tsx`,
    `components/vendor-expertise.tsx`, `lib/vendor-expertise{,-client}.ts`, `lib/vendor-expertise.test.ts`,
    the three 125 files and these two docs. None is on the list.

## 8. Refused, assumptions, owner decisions, stopped on

**Stopped on: nothing.** Neither stop condition was hit.

**Refused / not done:**
- No push, merge, apply, or database run. `LIGAMENT_CONTEXT.md` is on the do-not-edit list, so the
  migrations table is NOT updated; that is owed at apply time.
- Admins can DELETE an unused tag through PostgREST (the policy exists for the merge); there is no UI for
  it, and a tag in use cannot be deleted.
- Designations are not passed to `anyFilterActive()` on `main` (pre-existing, `page.tsx:1893-1900`), so a
  Designations-only filter shows the "no vendors yet" copy rather than the "filtered" copy. Expertise is
  passed; Designations was left alone.

**Assumptions:**
- **Numbering.** 125 as briefed. 122 to 124 are authored in parallel, so the pre-flight does not pin the
  policy count (it requires exactly +7). `docs/ambient-capture-design.md` section 7 sketches its own "125"
  (`:638`); that design must be renumbered.
- `org_members` has no trigger that refuses the test's synthetic member (unverified, section 4).
- PostgreSQL's regex accepts `\x` and `\u` escapes inside a bracket expression (unverified; the
  migration's own post-check and S9 stop it if not).
- Supabase's PostgREST returns PGRST205 or 42P01 for a missing table (both handled).

**Owner decisions required before merge:**
- **D1. Confirm R1, R2, R3** as built.
- **D2. Scope of the filter.** Built to match Designations: it narrows Active vendors only. A vendor added
  through Add vendor lands in Discovered, so its tags show on its card but the Expertise filter will not
  find it until it is active. Extending the filter to Invited and Discovered is a two-line change
  (`filteredInvitedRows` and `filteredDiscoveredRows`), but it would make Expertise the only filter that
  crosses columns, and the page's "Filters narrow Active vendors" line would need to change with it.
- **D3. Where the edit lives.** There was no production Edit vendor flow, so the edit is a per-card
  Expertise dialog on all three columns. Confirm, or name the edit surface you want.
- **D4. Members untag.** Any member may remove a tag from a vendor, as they may add one (R3 read as
  "editing a vendor's tags is a member action; the vocabulary is the admin's"). Confirm.
- **D5. Near-duplicate thresholds** (section 3) are a first cut; the tests pin them.
