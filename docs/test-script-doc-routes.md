# Test script: document routes and database errors

For branch `fix/doc-routes-and-db-errors` once it is deployed to https://withligament.com. Report:
`docs/doc-routes-and-db-errors-report.md`.

Two accounts, in two separate browsers (or one normal window and one private window):

- **Agency:** gmarkant@gmail.com
- **Vendor:** gmarkant@icloud.com. It must be assigned to at least one of the agency's projects.

A step passes only when its **Pass** line holds exactly. "A message, not a crash" means a short JSON body such
as `{"error":"Not found"}` or a toast in the page. It must never be a blank page, a Next.js error screen, or
text that names a table, column or policy.

## A. Files that must still work (regression)

1. **Agency library download.** Agency: open https://withligament.com/agency/documents and click the
   download link on any uploaded file.
   **Pass:** the file downloads with its label as the name.
2. **Send an onboarding package with files.** Agency: open https://withligament.com/agency/onboarding. Pick
   the vendor's partnership. Attach one library document, upload one new project document, add one external
   link, and send.
   **Pass:** a success message, and the vendor gets the email.
3. **Vendor downloads every onboarding document.** Vendor: open https://withligament.com/partner/onboarding,
   open the package from step 2, and click each document.
   **Pass:**
   - the library document and the uploaded project document both download;
   - the external link opens its own site.
4. **An older onboarding package still downloads.** Vendor: on the same page, open a package sent before
   this deploy, if one exists, and click each file.
   **Pass:** each file downloads.
   **If one answers `{"error":"Not found"}`,** record the package and the document label. That is the legacy
   residue described in the report, section 7; it is not a crash.
5. **Mark the package reviewed.** Vendor: on the package from step 2, click the button that marks it reviewed.
   **Pass:** the package shows as reviewed and no error appears.
6. **Vendor status update.** Vendor: open https://withligament.com/partner/projects, open the assigned
   project, and post a status update.
   **Pass:** the update appears.
   Agency: open https://withligament.com/agency/project, select that project, and resolve the update.
   **Pass:** it shows as resolved.
7. **Bid save.** Vendor: open https://withligament.com/partner/rfps, open an RFP that is still open, change
   one sentence of the proposal, and save.
   **Pass:** it saves, with no error toast.
8. **Guest bid attachment.** From a guest invite link (https://withligament.com/rfp/respond/{token}), upload an
   attachment, then click it.
   **Pass:** it downloads.

## B. Project documents: own document downloads and deletes

These routes have no page yet. Run the commands in the browser DevTools console while signed in, on any
https://withligament.com page. `PROJECT_ID` is the id in the vendor's project URL
(https://withligament.com/partner/projects/{PROJECT_ID}).

9. **Vendor uploads a document to its assignment.** The download route lets a vendor read a document only
   through the document's own assignment, so the vendor upload names it. Vendor console:
   ```js
   const eng = await (await fetch("/api/partner/projects/PROJECT_ID/active-engagement")).json()
   const fd = new FormData()
   fd.append("file", new File(["doc route test"], "doc-route-test.txt", { type: "text/plain" }))
   fd.append("projectId", "PROJECT_ID")
   fd.append("assignmentId", eng.engagements[0].assignmentId)
   fd.append("documentType", "other")
   const up = await (await fetch("/api/documents/upload", { method: "POST", body: fd })).json()
   up
   ```
   **Pass:** `{ success: true, document: { id: "...", ... } }`. Keep `up.document.id` (written `DOC_ID` below).
10. **Vendor downloads its own document.** Open
    `https://withligament.com/api/documents/DOC_ID?download=true`.
    **Pass:** `doc-route-test.txt` downloads and contains `doc route test`.
11. **Agency downloads the vendor's document on its project.** Agency browser: open the same link.
    **Pass:** the same file downloads.
12. **The agency cannot delete the vendor's document.** Agency console:
    ```js
    await (await fetch("/api/documents/delete", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ documentId: "DOC_ID" }) })).json()
    ```
    **Pass:** `{ error: "Document not found or access denied" }`. Step 10's link still downloads.
13. **Vendor deletes its own document.** Vendor console: the same command with its `DOC_ID`.
    **Pass:** `{ success: true }`. Step 10's link now answers `{"error":"Document not found"}`.
14. **Agency uploads and deletes its own document.** Agency console: repeat step 9 without the two lines
    that read and append the assignment (the agency's file goes to the project's shared folder), then steps
    10 and 13 as the agency.
    **Pass:** the upload returns an id, the file downloads, the delete answers `{ success: true }`, and the
    link then answers `{"error":"Document not found"}`.

## C. Error cases: a message, not a crash

15. **Unknown onboarding document.** Vendor: open
    https://withligament.com/api/partner/onboarding/file?documentId=00000000-0000-4000-8000-000000000000
    **Pass:** `{"error":"Not found"}`.
16. **Foreign host on the agency proxy.** Agency: open
    https://withligament.com/api/agency/blob-download?url=https%3A%2F%2Fattacker.private.blob.vercel-storage.com%2Fprojects%2F00000000-0000-4000-8000-000000000000%2Fshared%2F1_a.txt
    **Pass:** `{"error":"Not found"}`. Before this branch it was a 400 or a 500.
17. **Lookalike host on the vendor proxy.** Vendor: open
    https://withligament.com/api/partner/blob-download?url=https%3A%2F%2Fexample.blob.vercel-storage.com.evil.test%2Fprojects%2Fx%2Fy
    **Pass:** `{"error":"Not found"}`.
18. **Traversal URL on the guest proxy.** It is refused at the host check before the `..` is reached. The
    traversal rule itself is covered by `lib/server/storage-ownership.test.ts`, because a live test needs the
    store id. Open
    https://withligament.com/api/rfp/guest/file?token=abc&url=https%3A%2F%2Fexample.private.blob.vercel-storage.com%2Frfp-guest-uploads%2Fabc%2F..%2F..%2Fpartner-documents%2Fx
    **Pass:** `{"error":"Not found"}`.
19. **Unknown project document.** Either account: open
    https://withligament.com/api/documents/00000000-0000-4000-8000-000000000000
    **Pass:** `{"error":"Document not found"}`.
20. **A bid the vendor may no longer edit.** Vendor: find a bid of yours that the agency has awarded or
    declined, and try to save a change to it, from the page if it allows it. Otherwise use the console
    (`/api/partner/rfps/{inboxId}/response`, POST, as the page does).
    **Pass:** either the page refuses before saving, or the message reads "This bid can no longer be changed
    from here. Refresh the page to see its current status." The message must not contain "partner_rfp_responses",
    "policy" or "code=".

## Result

| Step | Pass / Fail | Note |
|---|---|---|
| 1 | | |
| 2 | | |
| 3 | | |
| 4 | | |
| 5 | | |
| 6 | | |
| 7 | | |
| 8 | | |
| 9 | | |
| 10 | | |
| 11 | | |
| 12 | | |
| 13 | | |
| 14 | | |
| 15 | | |
| 16 | | |
| 17 | | |
| 18 | | |
| 19 | | |
| 20 | | |
