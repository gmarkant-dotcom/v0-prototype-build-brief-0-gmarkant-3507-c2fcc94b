# Document routes and database errors: report

Branch `fix/doc-routes-and-db-errors`, from main at `c2ce27f`. Code and docs only. No migration, nothing
under `supabase/` changed, nothing pushed, merged, applied or run against a database.

Source: `docs/vendor-write-pass-2-design.md` section 4.3 (PD-2, PD-3), ruling 10 (bind `blob_path` and
`blob_url` to the project; the route half is required whatever the database half does) and ruling 42 (map
database refusals to 403 or 409, not 500).

## Commits

| Commit | Change |
|---|---|
| `b898d17` | `lib/server/storage-ownership.ts` and its test (67 assertions at that commit) |
| `7721c48` | Project document GET and DELETE prove the file before `get()` / `del()` |
| `c6fbeb5` | Helper accepts a percent-encoded `#` or `?` in a URL file name; 70 assertions |
| `bfbc78b` | Vendor onboarding file download proves the package document's blob |
| `16c9fa1` | Blob download proxies and upload delete: our store host only, canonical URL to storage |
| `2087a96` | `lib/server/db-refusal.ts` and its test (31 assertions) |
| `8691e2d` | Project document delete: row first, checked; upload and delete map refusals |
| `e8b9874` | Ruling 42 mapping in nine write routes; three routes stop sending database text |
| `a42c2cf` | Lint: an eslint-disable directive back above the line it covers |

## Stop conditions

Neither was hit.

- **S1, a fix needs a database change: no.** Every check is on the row the route has already read, plus one
  roster read through the existing service-role helper.
- **S2, legacy files cannot be told apart safely: no, with one measurable residue.**
  - **Project documents have no legacy rows.** The writer has built `projects/{projectId}/assignments/{a}/...`
    or `projects/{projectId}/shared/...` since the file was created (`df5041a`, now
    `app/api/documents/upload/route.ts:87-92`), and it is the only writer of `project_documents`.
  - **Onboarding package documents are mostly legacy.** `/api/upload` never org-prefixes the
    `agency-onboarding` or `onboarding-project` folders (`app/api/upload/route.ts:120-134`), and library
    files from before the org prefix carry none either. These shapes can still be told apart safely. Each
    names its uploader (`{folder}/{uploaderUserId}/{file}`), and the route accepts the file only when that
    uploader is a member of the partnership's lead organization. That is the library route's legacy rule
    (`app/api/agency/library-documents/file/route.ts:66-78`).
  - **The residue:** a document whose uploader has since left the agency, or one stored under another folder
    such as `documents/`, now answers 404. I could not count these rows (no database access). The query to
    count them is in section 7.

## 1. STEP 0 (a): every route that passes a stored or supplied path or URL to storage

`get()` from @vercel/blob sends `Authorization: Bearer {BLOB_READ_WRITE_TOKEN}` to any host ending in
`.blob.vercel-storage.com` (`node_modules/@vercel/blob/dist/index.js:114-141`). Given a pathname, it builds
`https://{store}.{access}.blob.vercel-storage.com/{pathname}` and fetches it, so a `..` segment in a pathname
moves the request elsewhere in the store.

| Route | Storage call (before) | Value | What proved it belonged to the caller, before |
|---|---|---|---|
| GET `/api/documents/[id]` | `get(document.blob_path)` `app/api/documents/[id]/route.ts:78` | stored `blob_path` | **Nothing.** The row's access check (:70-75) only. PD-2. |
| DELETE `/api/documents/delete` | `del(document.blob_url)` `app/api/documents/delete/route.ts:31` | stored `blob_url` | **Nothing.** The row's `uploaded_by = user.id` (:23) only. PD-3. |
| GET `/api/partner/onboarding/file` | `get(url)` `app/api/partner/onboarding/file/route.ts:76` | stored `onboarding_package_documents.url` | **Nothing about the file.** The row belongs to the vendor's partnership (:49-65). The host check was `includes("vercel-storage.com")` (:72, `lib/vercel-blob-url.ts:3-10`), which a lookalike host passes. |
| GET `/api/agency/library-documents/file` | `get(url)` `app/api/agency/library-documents/file/route.ts:80` | stored `blob_url` | **Already proved.** Our store exactly (:51), org prefix equals `row.org_id` (:66-67), legacy uploader is a member (:68-78). **Left unchanged.** |
| GET `/api/agency/blob-download?url=` | `get(blobUrl)` `app/api/agency/blob-download/route.ts:116` | request URL (from stored bid attachments) | The path names a project, inbox or guest token the caller's organization owns (:68-114). The host check was `includes()` (:41): a lookalike host or another store received the token. |
| GET `/api/partner/blob-download?url=` | `get(blobUrl)` `app/api/partner/blob-download/route.ts:70` | request URL | The path names a project the vendor is assigned to (:50-68). Same host weakness (:27). |
| GET `/api/rfp/guest/file?token=&url=` | `get(blobUrl)` `app/api/rfp/guest/file/route.ts:62` | request URL | The path is under `rfp-guest-uploads/{this token}/` and the token is live (:35-60). Same host weakness (:29). |
| DELETE `/api/upload/delete` | `del(url)` `app/api/upload/delete/route.ts:37` | request URL | The path's second segment is the caller's user id (:25-35). No host check. No UI calls it. |
| GET `/api/avatar` | `getDownloadUrl(avatar_url)` `app/api/avatar/route.ts:25` | caller's own `profiles.avatar_url` | Not a storage read: it builds a URL and redirects. No token is sent. Out of scope (finding F9). |

**Not storage calls, checked and excluded:**

- **Budget documents.** `lib/server/budget/**` has no `get`, `del` or blob import. It validates `blob_path` at
  write (`lib/server/budget/documents.ts:27-30`), and its serving route is not built
  (`lib/server/budget/schema.ts:179-186`). Read only, as briefed.
- **Agreements** (`assignment_agreements`) store no file this server reads.
- **Partner documents** (`partner-documents/...`, `app/api/partner/documents/upload/route.ts:104`) have no
  server-side reader.
- **Uploads** (`put()` in `app/api/upload`, `documents/upload`, `partner/documents/upload`,
  `partner/rfp-bid/upload`, `rfp/guest/upload`) build their paths server-side.
- **Server `fetch()` of a stored URL.** None in `app/api` or `lib` (`app/api/logo/route.tsx:11` fetches a
  font, `app/api/extract-google-doc/route.ts:46` a Google export URL).

## 2. STEP 0 (b): the organization-prefixed layout and legacy files

- **Library precedent** (`lib/vercel-blob-url.ts:80-194`, from `fix/route-boundary-urgent`):
  - The layout is `agency-library/org/{orgId}/{uploader}/{ts}-{name}` and
    `reference-materials/org/{orgId}[/{projectId}]/{uploader}/{ts}-{name}`. The org id comes from
    `org_members` on the session, never from the request (`app/api/upload/route.ts:120-134`).
  - The rule is "our store" (`ourBlobStoreAccess`, store id = 4th `_` field of the token, exact host) plus the
    org segment.
  - Legacy shapes, `agency-library/{uploader}/...` and `reference-materials/{agencyId}[/{project}]/{uploader}/...`,
    are grandfathered by uploader membership.
- **Budget plan ruling 8** (`docs/budget-actuals-feeder-plan.md:158-159`, shape at :58-61):
  - New budget files go to `budget/{orgId}/{projectId}/{documentId}/{sha256}.{ext}`.
  - Existing `budget/{projectId}/` rows are grandfathered, not moved.
  - Not built yet. The code still writes `budget/{projectId}/` (`lib/server/budget/schema.ts:184-186`).
- **Project documents** use `projects/{projectId}/assignments/{assignmentId}/` or `projects/{projectId}/shared/`.
  The prefix is the project, not the organization; the project's organization is `projects.org_id`. There is
  no legacy shape.
- **Onboarding uploads** use `agency-onboarding/{uploader}/...` and `onboarding-project/{uploader}/...`. There is
  never an org prefix, so every such file is legacy by construction.
- **Vendor-side folders** (`partner-documents/{user}/`, `partner-rfp-bids/{user}/{inbox}/`,
  `rfp-guest-uploads/{token}/`) are prefixed by user or token, not organization.

## 3. STEP 0 (c): write routes on the ten tables, and what a refusal returned before

Before this branch, none of these sites special-cased 42501, 23514, P0001 or 23505. `[DNE]` marks a file
this task may not edit.

| Table | Write site | Who | Refusal returned, before |
|---|---|---|---|
| project_assignments | POST `app/api/projects/[id]/assignments/route.ts:177` | agency | thrown, 500 `Failed to create assignment` (:271) |
| project_assignments | PATCH same file :323 (vendor), :404 (agency) | vendor, agency | thrown, 500 `Failed to update assignment` (:481) |
| project_assignments | `[DNE]` `app/api/agency/rfp-responses/[id]/route.ts:1039`, `:1044` | agency | 500, fixed text (:1062-1068) |
| project_documents | INSERT `app/api/documents/upload/route.ts:100` | agency, vendor | 500 `Failed to save document record` (:118) |
| project_documents | DELETE `app/api/documents/delete/route.ts:34-37` | uploader | **ignored**, always `{success:true}`, after the file was already deleted |
| project_messages | INSERT `app/api/projects/[id]/messages/route.ts:264` | agency, vendor | thrown, 500 `Failed to send message` (:330) |
| partner_status_updates | INSERT `app/api/partner/projects/[projectId]/status-update/route.ts:210` | vendor | **500 with `insErr.message`** (:227) |
| partner_status_updates | UPDATE `app/api/agency/projects/[projectId]/status-updates/route.ts:176` | agency | 500 `Update failed`, also on 0 rows (:185, :187-188) |
| partner_status_updates | INSERT same file :335 | agency | 500 `Failed to save override` (:353) |
| partner_status_updates | browser `app/agency/project/page.tsx:222` | agency | shows `error.message`; not a route |
| assignment_agreements | PATCH `app/api/projects/[id]/agreements/[agreementId]/route.ts:99` | agency, vendor | thrown, 500 `Update failed` (:176) |
| assignment_agreements | UPSERT `app/api/projects/[id]/onboarding/deploy/route.ts:154` | agency | logged only (:164), 200 |
| onboarding_packages | INSERT `app/api/projects/[id]/onboarding-packages/route.ts:361` | agency | **500 with `pkgErr.message`** (:378) |
| onboarding_packages | UPDATE (mark reviewed) `app/api/partner/onboarding-packages/[id]/route.ts:54` | vendor | 500 `Update failed` (:66); 0 rows is PGRST116, also 500 |
| partner_rfp_responses | UPDATE/INSERT `app/api/partner/rfps/[id]/response/route.ts:369`, `:384` | vendor | **500 with `error.message` and `code=`** (:375-378, :389-392); catch **leaks `e.message`** (:655) |
| partner_rfp_responses | UPDATE/INSERT `app/api/rfp/guest/[token]/route.ts:677`, `:783` | guest (service role) | 500 fixed text (:684, :789) |
| partner_rfp_responses | `lib/server/rfp-response-private.ts:180`, `lib/magic-token-attach.ts:137`, `:217` | helpers | logged or mapped by callers; never returned raw |
| partner_rfp_responses | `[DNE]` `app/api/agency/rfp-responses/[id]/route.ts:482`, `:713`, `:812` | agency | logged; 500 fixed text (:820) |
| partner_rfp_response_versions | INSERT `app/api/partner/rfps/[id]/response/route.ts:425` | vendor | logged only (:435-443), 200 |
| partner_access_requests | browser only: `app/partner/marketplace/page.tsx:142`, `app/partner/network/page.tsx:542`, `[DNE]` `app/agency/pool/page.tsx:862`, `:896` | vendor, agency | silent or logged; no route |
| milestone_events | `lib/milestone-events.ts:328` (via `recordMilestones`) | many routes | never returned or thrown, by design (logs and Sentry, :339-379) |

**Existing mappers.** `lib/server/budget/result.ts:45` and `lib/server/budget/http.ts:60-77` are `[DNE]`, and
`http.ts:76` passes the database message on non-500 kinds. `lib/org-invitations.ts:76-136` handles only its
own LG codes. There are scattered inline checks (`app/api/org/invitations/route.ts:257`, `:271`;
`app/api/agency/rfp-closure/route.ts:234`). There was no general one.

## 4. Every storage route, before and after

| Route | Before | After |
|---|---|---|
| GET `/api/documents/[id]` | `get(document.blob_path)` (old :78), no file proof | `proveProjectDocumentFile(document)` `app/api/documents/[id]/route.ts:82`. `blob_path` must be a plain pathname under `projects/{project_id}/assignments/{assignment_id}/`, or `/shared/` when `assignment_id` is null. `blob_url` must be our store's URL for that exact pathname. Otherwise 404 `Document not found` (:83-86). `get(file.pathname)` at :89. |
| DELETE `/api/documents/delete` | `del(document.blob_url)` first (old :31), row delete unchecked | Same proof at `app/api/documents/delete/route.ts:35`, 404 otherwise. The row is deleted first and checked (:44-57): an error is mapped, and 0 rows is 403. Then `del(file.url)` (:61); a storage failure after that leaves an orphan file, never a dangling row. |
| GET `/api/partner/onboarding/file` | `get(url)` (old :76) for any `*vercel-storage.com*` URL | Not our store: redirect, never fetched with the token (:80-82). Our store: `onboardingDocumentOrgScoped(url, lead_org_id)` (:94) requires `{agency-library,reference-materials}/org/{lead_org_id}/`. Otherwise `onboardingDocumentLegacyUploader(url)` (:96) accepts only `agency-onboarding/{u}/{f}`, `onboarding-project/{u}/{f}` or a legacy library shape, and `{u}` must be in `resolveOrgMemberUserIds(lead_org_id)` (:98, service role, fails closed). Only then is that exact pathname passed as `grandfatheredPathname`. Anything else is 404 (:105-108). `get(file.target)` at :109. |
| GET `/api/agency/library-documents/file` | already proved (:51-78) | unchanged |
| GET `/api/agency/blob-download` | `includes()` host check (old :41), raw URL to `get()` | `parseOurBlobUrl` `app/api/agency/blob-download/route.ts:44`: exact store host, https, no credentials, port, query, fragment, dot segment or encoded separator; otherwise 404. The canonical URL replaces the raw one before the existing ownership checks and `get()` (:121). |
| GET `/api/partner/blob-download` | same weakness (old :27) | same, `app/api/partner/blob-download/route.ts:29`; `get()` at :74 |
| GET `/api/rfp/guest/file` | same weakness (old :29) | same, `app/api/rfp/guest/file/route.ts:31`; `get()` at :66 |
| DELETE `/api/upload/delete` | no host check, raw URL to `del()` | `parseOurBlobUrl` `app/api/upload/delete/route.ts:21`, 404 otherwise. The ownership rule runs on the parsed segments; `del(ref.target)` at :37. |

Status codes that changed for out-of-scope input: a foreign or lookalike host on the three proxies was a
400 (`Only Vercel Blob URLs are supported`) or a 500 (from `get()` throwing). It is now 404 `Not found`.

## 5. The error mapping and the routes that use it

`lib/server/db-refusal.ts`:

| Code | Meaning | Status | Message (default) |
|---|---|---|---|
| 42501 | RLS WITH CHECK, revoked grant, 121's guard | 403 | You do not have permission to make this change. |
| P0001 | a write-guard trigger's RAISE | 403 | same |
| 23514 | CHECK | 409 | This change conflicts with the current state of the record. Refresh and try again. |
| 23505 | unique | 409 | same |
| anything else | | `null`: the route keeps its own (generic) 500 | |

The body is `{ error }` only. The database `message`, `details`, `hint` and `code` never reach it; routes log
the code. It accepts a PostgREST `{ error }` value or the same object thrown, and takes per-route wording.

| Route | Site, after |
|---|---|
| POST `/api/documents/upload` | `app/api/documents/upload/route.ts:119` |
| DELETE `/api/documents/delete` | `app/api/documents/delete/route.ts:53`, `:56` (0 rows is 403), `:72` |
| POST `/api/projects/[id]/assignments` | `app/api/projects/[id]/assignments/route.ts:272` |
| PATCH `/api/projects/[id]/assignments` | same file `:482` |
| POST `/api/projects/[id]/messages` | `app/api/projects/[id]/messages/route.ts:332` |
| PATCH `/api/projects/[id]/agreements/[agreementId]` | `app/api/projects/[id]/agreements/[agreementId]/route.ts:177` |
| POST `/api/partner/projects/[projectId]/status-update` | `app/api/partner/projects/[projectId]/status-update/route.ts:230`; the 500 no longer carries `insErr.message` |
| PATCH `/api/agency/projects/[projectId]/status-updates` | `app/api/agency/projects/[projectId]/status-updates/route.ts:187`; 0 rows after a successful read is 403 (:194) |
| POST same (agency override) | same file `:360` |
| PATCH `/api/partner/onboarding-packages/[id]` (mark reviewed) | `app/api/partner/onboarding-packages/[id]/route.ts:69-72` (PGRST116 after a successful read is 403), `:78` |
| POST `/api/projects/[id]/onboarding-packages` | `app/api/projects/[id]/onboarding-packages/route.ts:381` (no longer sends `pkgErr.message`), `:400` |
| POST `/api/partner/rfps/[id]/response` | `app/api/partner/rfps/[id]/response/route.ts:385`, `:396`, with bid-specific wording `SAVE_REFUSED`; the 500 no longer carries `error.message` or `code=`. Catch at `:661` no longer sends `e.message`. A failed version insert keeps the save and returns `warning` |
| POST `/api/rfp/guest/[token]` | `app/api/rfp/guest/[token]/route.ts:685`, `:790` |

**Copy change a vendor will see.** 121's guard raises 42501 with "This bid is %, so it can no longer be
edited." (`supabase/migrations/121_vendor_write_guards.sql:378`). The vendor bid page shows `data.error`
(`app/partner/rfps/[id]/page.tsx:1072`). It now reads: "This bid can no longer be changed from here. Refresh
the page to see its current status."

**Not mapped, and why:**
- the `[DNE]` files;
- `onboarding/deploy` (`app/api/projects/[id]/onboarding/deploy/route.ts:154-164`): a loop that logs and
  continues. Turning that into a failure is a behaviour ruling (F4);
- `milestone_events`: best effort by design;
- `partner_access_requests`: no route.

## 6. Tests

| File | Run | Count |
|---|---|---|
| `lib/server/storage-ownership.test.ts` | `npx -y tsx lib/server/storage-ownership.test.ts` | **70 passed** |
| `lib/server/db-refusal.test.ts` | `npx -y tsx lib/server/db-refusal.test.ts` | **31 passed** |

The storage tests cover:
- own prefix allowed;
- other org refused;
- traversal refused, as `..`, `.`, `%2e%2e`, `.%2E`, encoded `/` and `\`, a double slash, or a pathname with
  `..`, `%`, `?` or `#`;
- other host refused: another store, a lookalike host, http, credentials, port, or no token;
- legacy exact match allowed; legacy mismatch, prefix-of and empty refused;
- the project document cases PD-2 and PD-3, another project, another vendor's assignment, and a shared row
  reaching assignment files;
- the onboarding shapes.

The mapper tests cover the four codes, non-refusals, overrides, a thrown error, the headers, and that no
database text and no em dash appear in a message.

Gates:
- `pnpm exec tsc --noEmit`: exit 0.
- `pnpm lint --format json`: 0 errors and 0 warnings in all 21 touched files. The repository has 153
  errors, all in untouched files.
- No do-not-edit file changed: `git diff --name-only c2ce27f..HEAD` lists only the 21 files above and these
  two docs.

## 7. Queries for the owner (read only; not run)

Project documents that the new check would refuse (expected 0; the table was reported to hold 0 rows):

```sql
select count(*) as total,
  count(*) filter (where blob_path not like 'projects/' || project_id || case when assignment_id is null
    then '/shared/%' else '/assignments/' || assignment_id || '/%' end) as path_outside_scope,
  count(*) filter (where blob_url is null or right(blob_url, length(blob_path) + 1) <> '/' || blob_path) as url_mismatch
from public.project_documents;
```

Onboarding package documents by what the vendor download now does:

```sql
with d as (
  select d.id, ps.lead_org_id, regexp_replace(d.url, '^https://[^/]+/', '') as path
  from public.onboarding_package_documents d
  join public.onboarding_packages p on p.id = d.package_id
  join public.partnerships ps on ps.id = p.partnership_id
  where d.url ~* '^https://[^/]+\.blob\.vercel-storage\.com/'
), c as (
  select d.*,
    case
      when path ~ ('^(agency-library|reference-materials)/org/' || lead_org_id::text || '/') then 'org_prefixed_own'
      when path ~ '^(agency-library|reference-materials)/org/' then 'org_prefixed_other_org_404'
      when path ~ '^(agency-onboarding|onboarding-project|agency-library)/[0-9a-f-]{36}/[^/]+$'
        or path ~ '^reference-materials/[^/]+(/[^/]+)?/[0-9a-f-]{36}/[^/]+$' then 'legacy_uploader'
      else 'other_shape_404'
    end as bucket,
    (regexp_match(path, '([0-9a-f-]{36})/[^/]+$'))[1] as uploader
  from d
)
select bucket,
  case when bucket = 'legacy_uploader' then exists (
    select 1 from public.org_members m where m.org_id = c.lead_org_id and m.user_id::text = c.uploader) end as uploader_is_member,
  count(*)
from c group by 1, 2 order by 1, 2;
```

The rows that now 404 are `org_prefixed_other_org_404`, `other_shape_404`, and `legacy_uploader` with
`uploader_is_member = false`. A URL on a different Blob store is redirected, not refused; this query does not
separate stores because the store id lives in the token.

## 8. Security review list

- `lib/server/storage-ownership.ts:68-116` `parseStoredBlobRef`: host via `ourBlobStoreAccess`, raw
  dot-segment test before URL normalisation (:91), per-segment decode, canonical `target` (:100), and the
  pathname form refusing `%`, `?`, `#` and a leading `/` (:107-113).
- `lib/server/storage-ownership.ts:122-157`: `scopePrefix`, and `blobWithinScope` (:142), which matches the
  prefix segment by segment with at least one segment below it and grandfathers only on exact equality.
- `lib/server/storage-ownership.ts:171-198`: the project document prefix at assignment level, and `blob_url`
  equal to `blob_path`.
- `lib/server/storage-ownership.ts:210-240`: onboarding org scope and legacy uploader shapes. Vendor folders,
  `projects/`, `partner-rfp-bids/` and org-prefixed paths are excluded from legacy.
- `app/api/documents/[id]/route.ts:82-89` and `app/api/documents/delete/route.ts:35-61`.
- `app/api/partner/onboarding/file/route.ts:80-109`: the redirect for a foreign host, and the service-role
  roster read via `lib/notifications.ts:103-130`.
- `app/api/agency/blob-download/route.ts:44-48`, `app/api/partner/blob-download/route.ts:29-33`,
  `app/api/rfp/guest/file/route.ts:31-35`, `app/api/upload/delete/route.ts:21-37`.
- `lib/server/db-refusal.ts:33-60`: the codes and the body shape.
- `app/api/partner/rfps/[id]/response/route.ts:385`, `:396`, `:661`,
  `app/api/partner/projects/[projectId]/status-update/route.ts:230`,
  `app/api/projects/[id]/onboarding-packages/route.ts:381`: the former leaks.

## 9. Findings for the owner

- **F1, high (not changed; scope question).** `GET /api/partner/blob-download` lets any vendor assigned to a
  project read any file under `projects/{p}/`, including another vendor's
  `projects/{p}/assignments/{theirs}/...` (`app/api/partner/blob-download/route.ts:59-71`). The caller needs the
  path, which has a millisecond timestamp. The fix would be "an assignment path must be one of the caller's
  own". I did not apply it, because whether `/shared/` files are meant for every vendor on the project is a
  visibility ruling.
- **F2, medium (not changed).** The `partner-rfp-bids/{id}/` branch of `GET /api/agency/blob-download`
  compares the path's id with `partner_rfp_responses.vendor_org_id` (`app/api/agency/blob-download/route.ts:79-89`).
  The uploader writes `user.id` there (`app/api/partner/rfp-bid/upload/route.ts:118`). For any vendor whose
  organization id is not its user id (every organization created after 079), the agency's download of that
  vendor's bid attachment answers 404. Fails closed. Bid attachments are the bids area.
- **F3, medium (not changed).** The vendor bid page sends bid attachments (`partner-rfp-bids/...`) to
  `/api/partner/blob-download` (`app/partner/rfps/[id]/page.tsx:1758`), which accepts only `projects/` paths
  and answers 400. A vendor cannot download its own bid attachment there, both before and after this branch.
- **F4, low.** The `assignment_agreements` upsert in onboarding deploy logs and continues with a 200
  (`app/api/projects/[id]/onboarding/deploy/route.ts:154-164`). Whether a refused agreement should fail the
  deploy is a ruling.
- **F5, low.** A refused UPDATE that comes back as PGRST116 from `.single()` (row level security filtered it)
  is still a 500 in the assignments PATCH (`app/api/projects/[id]/assignments/route.ts:322-332`) and the
  agreements PATCH (`app/api/projects/[id]/agreements/[agreementId]/route.ts:98-105`). Ruling 42 named 42501;
  I mapped PGRST116 only where the route had just read the same row (mark reviewed, agency status PATCH).
- **F6, low.** `POST /api/documents/upload` stores the blob before the row. A refused insert leaves an orphaned
  file (`app/api/documents/upload/route.ts:94-120`).
- **F7.** The `[DNE]` write sites in `app/api/agency/rfp-responses/[id]/route.ts` (:482, :713, :812, :1039,
  :1044) and `app/agency/pool/page.tsx` (:862, :896) are unmapped. They need the mapper when that work allows.
- **F8, low.** `lib/server/budget/http.ts:76` (`[DNE]`) returns the database message for non-500 kinds. The
  budget serving route (not built) must run `blobWithinScope` with `budget/{projectId}/` grandfathered and
  `budget/{orgId}/{projectId}/` as the prefix, per ruling 8.
- **F9, low.** `GET /api/avatar` redirects to whatever the caller stored in its own `avatar_url`
  (`app/api/avatar/route.ts:25-26`). It is an open redirect on the caller's own value. No token is involved.
- **F10, low (unchanged behaviour).** A vendor that uploads a project document with no `assignmentId` gets a
  row it cannot download. `GET /api/documents/[id]` admits a vendor only through the row's own assignment
  (`app/api/documents/[id]/route.ts:21-35`, `:70-75`). The test script's vendor steps therefore name the
  assignment.
- **F11.** The new `warning` field on the bid save is not displayed by the vendor page yet
  (`app/partner/rfps/[id]/page.tsx` reads only `error` and `detail`).

## 10. Refused, assumptions, stopped on

- **Refused:** nothing.
- **Assumptions:**
  - **A1.** "Matches the exact path recorded on that same row" is implemented this way. For project
    documents, `blob_url` must name exactly `blob_path`. For onboarding documents, the URL is grandfathered
    only for the one pathname whose uploader the route has just proved is a member.
  - **A2.** `SUPABASE_SERVICE_ROLE_KEY` is set in production. The live guest file route needs it
    (`app/api/rfp/guest/file/route.ts:40-41`). `lib/feature-flags.ts:42` records that it is also present in
    preview. Without it the onboarding legacy check fails closed (404) and logs.
  - **A3.** Project documents have no rows outside the writer's shape. The table was reported at 0 rows
    (`docs/vendor-write-pass-2-design.md:253`), not observed here. Query in section 7.
  - **A4.** The project document prefix is at assignment level, not only the `projects/{project_id}/` that
    ruling 10 states. It is stricter, and it matches the only writer.
- **Stopped on:** nothing.
