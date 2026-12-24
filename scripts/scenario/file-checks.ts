/**
 * Every kind of file: the people who may open it can, and the people who may not cannot. Each check
 * uploads through the app's own route and opens the file at the address the screen links to.
 *
 * The vendors made here are companies of the new kind: their company id is not a person's id.
 */
import { attachmentHref } from "../../lib/bid-shared"
import { put } from "@vercel/blob/client"
import { MAX_REQUEST_FILE_BYTES, uploadLimitBytes } from "../../lib/upload-rules"
import type { Actor } from "./actors"
import type { Check, Ctx } from "./scenario"
import { fail, notRun, pass } from "./checks"
import { buttonOf, open } from "./invitation-checks"

const NO_CAPTURE = "email capture is only available against the local scenario server (pnpm scenario:serve)"
const PDF = "%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n"
const LOG = { logPath: "[a file]" }

type Who = "agencyAdmin" | "agencyMember" | "agencyB" | "vendor2" | Actor | null
type Expected = [who: Who, name: string, path: string, may: boolean]

const pdf = (c: Ctx, name: string, fields: Record<string, string>) => {
  const form = new FormData()
  form.append("file", new Blob([PDF], { type: "application/pdf" }), `${name}-${c.runId}.pdf`)
  for (const [k, v] of Object.entries(fields)) form.append(k, v)
  return form
}
const actorOf = (c: Ctx, who: Who): Actor | null => (typeof who === "string" ? c.actors[who] : who)
/** The link the agency's screens put on an attachment. */
const agencyLink = attachmentHref
const vendorLink = (url: string) => `/api/partner/blob-download?url=${encodeURIComponent(url)}`
const guestLink = (token: string, url: string) => `/api/rfp/guest/file?token=${encodeURIComponent(token)}&url=${encodeURIComponent(url)}`

/** Who opened it and who did not, against who should. "Opened" means the file itself came back. */
async function tryAll(c: Ctx, expected: Expected[]): Promise<string[]> {
  const problems: string[] = []
  for (const [who, name, path, may] of expected) {
    if (!path.startsWith("/")) {
      if (may) problems.push(`${name} is given the storage address, which opens for nobody`)
      continue
    }
    const res = await c.attemptAs(actorOf(c, who), "GET", path, undefined, LOG)
    const opened = res.status === 200 && res.text.startsWith("%PDF")
    if (opened !== may) problems.push(`${name} ${may ? "cannot open it" : "CAN OPEN IT"} (${res.status})`)
  }
  return problems
}

/** Uploads and remembers the file so that clean removes it. */
async function store(c: Ctx, who: Who, path: string, form: FormData): Promise<string> {
  const res = await c.attemptAs(actorOf(c, who), "POST", path, form)
  if (!res.ok || !res.json?.url) throw new Error(`${path} answered ${res.status}: ${res.json?.error ?? res.text.slice(0, 120)}`)
  c.manifest.blobUrls.push(res.json.url)
  return res.json.url
}

async function guestInvite(c: Ctx, suffix: string, scope: string, extra: Record<string, unknown> = {}) {
  const email = c.testAddress(suffix)
  const res = await c.attempt("agencyAdmin", "POST", "/api/agency/rfp/magic-link", {
    project_id: c.ids.projectA,
    vendor_email: email,
    vendor_name: "Alex Reed",
    scope_item_name: scope,
    scope_item_description: "A small job (test).",
    require_terms_disclosure: false,
    ...extra,
  })
  if (!res.ok || !res.json?.token) throw new Error(`the guest link answered ${res.status}: ${res.json?.error ?? "no link"}`)
  return { email, token: res.json.token as string }
}

const bidAndDocuments: Check = {
  id: "files.bid-and-onboarding",
  says: "A new vendor's bid attachment opens for the agency that asked, and the agency's onboarding document opens for that vendor; for nobody else",
  check: async (c) => {
    if (!c.emails()) return notRun(NO_CAPTURE)
    const email = c.testAddress("file-bid")
    const scope = "Title sequence"
    const id = `scope-title-${c.runId}`
    const sent = await c.attempt("agencyAdmin", "POST", "/api/agency/broadcast-rfp", {
      projectId: c.ids.projectA,
      requireTermsDisclosure: false,
      masterRfp: { projectName: "File test", overview: c.f.overview },
      items: [{ scopeItemId: id, scopeItem: { id, name: scope, description: "A small job (test)." }, partnerIds: [], newRecipients: [{ email }], releaseBudget: false }],
    })
    if (!sent.ok) return fail(`sending the request answered ${sent.status}`)
    const button = buttonOf(c, email)
    if (!button) return fail("no email with a button was captured")
    const vendor = await c.addVendor("file-bid", "Lee Marsh", "Marsh Titles (test)")
    if (vendor.orgId === vendor.userId) return fail("the vendor is not a company of the new kind, so this would prove nothing")
    await open(c, vendor, button)
    const inboxId = (await c.find("partner_rfp_inbox", { recipient_email: email }, "id"))[0]?.id as string

    const inBid = await store(c, vendor, "/api/partner/rfp-bid/upload", pdf(c, "bid", { inboxId }))
    const notInBid = await store(c, vendor, "/api/partner/rfp-bid/upload", pdf(c, "left-out", { inboxId }))
    const bid = await c.attemptAs(vendor, "POST", `/api/partner/rfps/${inboxId}/response`, {
      status: "submitted",
      proposal_text: "One title sequence, two rounds (test).",
      budget_proposal: JSON.stringify({ amount: 12000, currency: "USD" }),
      timeline_proposal: JSON.stringify({ duration: 3, unit: "Weeks" }),
      attachments: [{ type: "work_example", label: "Storyboard (test)", url: inBid }],
    })
    if (!bid.ok) return fail(`the bid answered ${bid.status}: ${bid.text.slice(0, 160)}`)
    const problems = (
      await tryAll(c, [
        ["agencyAdmin", "the agency", agencyLink(inBid), true],
        ["agencyMember", "a colleague at the agency", agencyLink(inBid), true],
        ["agencyB", "another agency", agencyLink(inBid), false],
        ["agencyAdmin", "a file left out of the bid: the agency", agencyLink(notInBid), false],
        [vendor, "the vendor", vendorLink(inBid), true],
        ["vendor2", "another vendor", vendorLink(inBid), false],
        [null, "someone signed out", agencyLink(inBid), false],
      ])
    ).map((p) => `bid attachment: ${p}`)

    // The agency's document, once this vendor has the work.
    const response = (await c.find("partner_rfp_responses", { inbox_item_id: inboxId }, "id"))[0]
    const award = await c.attempt("agencyAdmin", "PATCH", `/api/agency/rfp-responses/${response?.id}`, { status: "awarded" })
    if (!award.ok) return fail([...problems, `the award answered ${award.status}`].join("; "))
    const partnership = (await c.find("partnerships", { lead_org_id: c.actors.agencyAdmin.orgId, vendor_org_id: vendor.orgId }, "id"))[0]
    const assignment = (await c.find("project_assignments", { project_id: c.ids.projectA!, partnership_id: partnership?.id ?? "" }, "id"))[0]
    const packet = await store(c, "agencyAdmin", "/api/upload", pdf(c, "packet", { folder: "onboarding-project" }))
    const pack = await c.attempt("agencyAdmin", "POST", `/api/projects/${c.ids.projectA}/onboarding-packages`, {
      partnershipId: partnership?.id,
      assignmentId: assignment?.id,
      kickoffType: "none",
      documents: [{ documentRole: "project_doc", label: "Call sheet (test)", url: packet }],
    })
    if (!pack.ok) return fail([...problems, `the onboarding package answered ${pack.status}: ${pack.text.slice(0, 120)}`].join("; "))
    const shown = await c.attemptAs(vendor, "GET", `/api/partner/projects/${c.ids.projectA}/active-engagement`)
    const link = ((shown.json?.engagements as { onboardingDocuments: { url: string }[] }[] | undefined) ?? [])[0]?.onboardingDocuments[0]?.url
    if (!link) problems.push("onboarding document: the vendor's project page has no link to it")
    else if (!link.startsWith("/")) problems.push("onboarding document: the vendor's project page links the storage address, which opens for nobody")
    else
      problems.push(
        ...(
          await tryAll(c, [
            [vendor, "the vendor", link, true],
            ["vendor2", "another vendor", link, false],
          ])
        ).map((p) => `onboarding document: ${p}`)
      )
    return problems.length ? fail(problems.join("; ")) : pass("9 downloads as expected")
  },
}

const guestBid: Check = {
  id: "files.guest-bid",
  says: "A guest's attachment opens for the guest and the agency, and still opens for the guest after they make an account",
  check: async (c) => {
    const { email, token } = await guestInvite(c, "file-guest", "Voice recording")
    const other = await guestInvite(c, "file-guest2", "Voice recording, second")
    const url = await store(c, null, "/api/rfp/guest/upload", pdf(c, "guest", { token }))
    const leftOut = await store(c, null, "/api/rfp/guest/upload", pdf(c, "guest-left-out", { token }))
    const bid = await c.attemptAs(null, "POST", "/api/rfp/guest/bid", {
      token,
      proposal_text: "Two voices, one day (test).",
      budget_proposal: { amount: 3000, currency: "USD" },
      timeline_proposal: "One week",
      attachments: [{ type: "file", label: "Voice sample (test)", url }],
    })
    if (!bid.ok) return fail(`the guest bid answered ${bid.status}: ${bid.text.slice(0, 160)}`)
    const problems = await tryAll(c, [
      [null, "the guest", guestLink(token, url), true],
      [null, "another guest", guestLink(other.token, url), false],
      ["agencyAdmin", "the agency", agencyLink(url), true],
      ["agencyB", "another agency", agencyLink(url), false],
      ["agencyAdmin", "a file left out of the bid: the agency", agencyLink(leftOut), false],
    ])
    const person = await c.addVendor("file-guest", "Alex Reed", "Reed Voices (test)")
    if (person.email !== email) return fail("the account does not have the guest's address")
    await c.attemptAs(person, "GET", "/api/partner/rfps")
    problems.push(
      ...(await tryAll(c, [
        [person, "the guest, now with an account,", vendorLink(url), true],
        ["vendor2", "another vendor", vendorLink(url), false],
      ]))
    )
    return problems.length ? fail(problems.join("; ")) : pass("7 downloads as expected")
  },
}

const materials: Check = {
  id: "files.reference-materials",
  says: "A file the agency attaches to a request opens for the guest it was sent to, and for no other guest",
  check: async (c) => {
    const folder = `reference-materials/${c.actors.agencyAdmin.orgId}/${c.ids.projectA}`
    const up = await c.attempt("agencyAdmin", "POST", "/api/upload", pdf(c, "reference", { folder }))
    if (!up.ok) return fail(`the agency cannot attach a file at all: the upload answered ${up.status} (${up.json?.error ?? ""})`)
    const url = up.json.url as string
    c.manifest.blobUrls.push(url)
    const library = await store(c, "agencyAdmin", "/api/upload", pdf(c, "client", { folder: "agency-library" }))
    const foreign = await store(c, "agencyB", "/api/upload", pdf(c, "foreign", { folder: "agency-library" }))
    const file = (label: string, at: string) => ({ type: "file", label, url: at, created_at: new Date().toISOString() })
    const asked = await guestInvite(c, "file-ref", "Set dressing", { reference_materials: [file("Look book", url), file("Client guide", library), file("Not ours", foreign)] })
    const other = await guestInvite(c, "file-ref2", "Set dressing, second")
    const problems = await tryAll(c, [
      [null, "the guest", guestLink(asked.token, url), true],
      [null, "a client file attached: the guest", guestLink(asked.token, library), true],
      [null, "another agency's file, named in the request: the guest", guestLink(asked.token, foreign), false],
      [null, "a guest who was not sent it", guestLink(other.token, url), false],
    ])
    return problems.length ? fail(problems.join("; ")) : pass("4 downloads as expected")
  },
}

const libraryAndInsurance: Check = {
  id: "files.library-and-insurance",
  says: "A client document opens for the agency that keeps it, and a certificate of insurance for the vendor who uploaded it",
  check: async (c) => {
    const url = await store(c, "agencyAdmin", "/api/upload", pdf(c, "library", { folder: "agency-library" }))
    const saved = await c.attempt("agencyAdmin", "POST", "/api/agency/library-documents", { section: "agency", kind: "other", label: `File test ${c.runId}`, source_type: "file", blob_url: url, file_name: "library.pdf" })
    const id = saved.json?.document?.id
    if (!id) return fail(`saving a library document answered ${saved.status}: ${saved.text.slice(0, 160)}`)
    const vendor = await c.addVendor("file-coi", "Sam Ortiz", "Ortiz Rigging (test)")
    const certificate = await store(c, vendor, "/api/partner/documents/upload", pdf(c, "certificate", { docId: "coi" }))
    const path = `/api/agency/library-documents/file?id=${id}`
    const problems = await tryAll(c, [
      ["agencyAdmin", "client document: the agency", path, true],
      ["agencyMember", "client document: a colleague", path, true],
      ["agencyB", "client document: another agency", path, false],
      [vendor, "certificate: the vendor", vendorLink(certificate), true],
      ["vendor2", "certificate: another vendor", vendorLink(certificate), false],
      ["agencyAdmin", "certificate: an agency", agencyLink(certificate), false],
    ])
    await c.attempt("agencyAdmin", "DELETE", `/api/agency/library-documents/${id}`)
    return problems.length ? fail(problems.join("; ")) : pass("6 downloads as expected")
  },
}

const refusedInWords: Check = {
  id: "files.refused-in-words",
  says: "A file that is too large, empty or of the wrong type is refused in words, on every upload; two files with one name both arrive",
  check: async (c) => {
    const { token } = await guestInvite(c, "file-limit", "Costume fitting")
    const inboxId = c.ids.inboxV1
    const routes: [name: string, who: Who, path: string, fields: Record<string, string>][] = [
      ["guest", null, "/api/rfp/guest/upload", { token }],
      ["library", "agencyAdmin", "/api/upload", { folder: "agency-library" }],
      ["logo", "agencyAdmin", "/api/upload", { folder: "agency-logos" }],
      ["certificate", c.actors.vendor1, "/api/partner/documents/upload", { docId: "coi" }],
      ["brief", "agencyAdmin", "/api/documents/extract-text", {}],
    ]
    if (inboxId) routes.push(["bid", c.actors.vendor1, "/api/partner/rfp-bid/upload", { inboxId }])
    const bad: [name: string, file: Blob, as: string, words: RegExp][] = [
      ["empty", new Blob([]), "empty.pdf", /is empty/],
      ["a program", new Blob(["MZ"]), "setup.exe", /not a type we can take/],
    ]
    const problems: string[] = []
    for (const [name, who, path, fields] of routes) {
      for (const [what, blob, as, words] of bad) {
        const form = new FormData()
        for (const [k, v] of Object.entries(fields)) form.append(k, v)
        form.append("file", blob, as)
        const res = await c.attemptAs(actorOf(c, who), "POST", path, form)
        if (res.json?.url) c.manifest.blobUrls.push(res.json.url)
        if (res.status !== 400 || !words.test(String(res.json?.error))) problems.push(`${name}, ${what}: ${res.status} ${String(res.json?.error ?? "").slice(0, 60)}`)
      }
    }
    const twice = [await store(c, null, "/api/rfp/guest/upload", pdf(c, "same", { token })), await store(c, null, "/api/rfp/guest/upload", pdf(c, "same", { token }))]
    if (twice[0] === twice[1]) problems.push("two files with one name became one")
    return problems.length ? fail(problems.join("; ")) : pass(`${routes.length * bad.length} files refused`)
  },
}

/**
 * A file too large for a request to the server goes straight to storage. This walks the same three steps
 * the browser does (lib/upload-rules.ts, sendUpload), and tries to misuse each of them.
 */
const largeFiles: Check = {
  id: "files.large",
  says: "A 6 MB file goes straight to storage and opens for the agency; a permission fits one file, one place and one type, and only for who may",
  check: async (c) => {
    const { token } = await guestInvite(c, "file-large", "Aerial filming")
    const other = await guestInvite(c, "file-large2", "Aerial filming, second")
    const problems: string[] = []
    const body = new Uint8Array(6 * 1024 * 1024)
    body.set(new TextEncoder().encode(PDF))
    const to = "/api/rfp/guest/upload"
    const ask = (who: Who, over: Record<string, unknown> = {}) =>
      c.attemptAs(actorOf(c, who), "POST", "/api/uploads/permission", { to, fields: { token }, name: `reel-${c.runId}.pdf`, size: body.length, type: "application/pdf", ...over })
    const finish = (who: Who, pathname: string, over: Record<string, unknown> = {}) =>
      c.attemptAs(actorOf(c, who), "POST", "/api/uploads/finish", { to, fields: { token }, name: "reel.pdf", pathname, ...over })
    const send = (pathname: string, content: Uint8Array, permission: string, contentType = "application/pdf") =>
      put(pathname, new Blob([content as BlobPart]), { access: "private", token: permission, contentType }).then(
        (b) => (c.manifest.blobUrls.push(b.url), "stored"),
        () => "refused"
      )
    const expect = (what: string, got: unknown, want: unknown) => got === want || problems.push(`${what}: ${got}, expected ${want}`)

    const allowed = await ask(null)
    if (!allowed.ok) return fail(`permission answered ${allowed.status}: ${allowed.text.slice(0, 160)}`)
    const { pathname, permission } = allowed.json as { pathname: string; permission: string }
    expect("finishing before anything arrived", (await finish(null, pathname)).status, 400)
    expect("the permission used for another place", await send(pathname.replace("reel", "other"), body, permission), "refused")
    expect("the permission used for another type", await send(pathname, body, permission, "text/html"), "refused")
    expect("the permission used for a larger file", await send(pathname, new Uint8Array(uploadLimitBytes("document") + 1), permission), "refused")
    expect("the file", await send(pathname, body, permission), "stored")
    expect("the permission used twice", await send(pathname, body, permission), "refused")
    expect("another guest claims the file", (await finish(null, pathname, { fields: { token: other.token } })).status, 404)
    const done = await finish(null, pathname)
    if (!done.ok) return fail([...problems, `finishing answered ${done.status}: ${done.text.slice(0, 160)}`].join("; "))
    expect("the size the server saw", done.json.size, body.length)

    // One whose content is not what its name says.
    const second = await ask(null, { name: `not-a-${c.runId}.pdf` })
    await send(second.json.pathname, new TextEncoder().encode("MZ a program"), second.json.permission)
    expect("a program named .pdf", (await finish(null, second.json.pathname)).status, 400)
    expect("and it was deleted", (await finish(null, second.json.pathname)).json?.error, "The file did not arrive. Choose it again.")

    expect("permission for 26 MB", (await ask(null, { size: 26 * 1024 * 1024 })).status, 400)
    expect("permission for a program", (await ask(null, { name: "a.exe", type: "" })).status, 400)
    expect("permission with no such link", (await ask(null, { fields: { token: "none" } })).status, 400)
    expect("permission for a route that is not an upload", (await ask(null, { to: "constructor" })).status, 400)
    const library = { to: "/api/upload", fields: { folder: "agency-library" } }
    expect("a stranger asks for the agency's library", (await ask(null, library)).status, 401)
    expect("a vendor asks for a request that is not theirs", (await ask("vendor2", { to: "/api/partner/rfp-bid/upload", fields: { inboxId: c.ids.projectA } })).status, 404)
    expect("a vendor asks for the brief reader", (await ask("vendor2", { to: "/api/documents/extract-text", fields: {} })).status, 402)

    // The bid. An address nobody uploaded, or somebody else's file, is not taken.
    const bid = (urls: string[]) =>
      c.attemptAs(null, "POST", "/api/rfp/guest/bid", {
        token,
        proposal_text: "One day of aerial filming (test).",
        budget_proposal: { amount: 8000, currency: "USD" },
        timeline_proposal: "Two weeks",
        attachments: urls.map((url) => ({ type: "file", label: "Reel (test)", url })),
      })
    const theirs = await store(c, null, to, pdf(c, "theirs", { token: other.token }))
    expect("a bid listing another guest's file", (await bid([theirs])).status, 400)
    expect("a bid listing a file that never arrived", (await bid([done.json.url.replace("reel", "gone")])).status, 400)
    expect("a bid with 11 attachments", (await bid(Array.from({ length: 11 }, (_, i) => `https://example.com/${i}`))).status, 400)
    const sent = await bid([done.json.url])
    if (!sent.ok) return fail([...problems, `the bid answered ${sent.status}: ${sent.text.slice(0, 160)}`].join("; "))
    problems.push(
      ...(await tryAll(c, [
        ["agencyAdmin", "the agency", agencyLink(done.json.url), true],
        ["agencyB", "another agency", agencyLink(done.json.url), false],
      ]))
    )

    // A long brief: read, and not kept.
    const text = new TextEncoder().encode(`A film about a lighthouse (test). `.repeat(150_000))
    const brief = { to: "/api/documents/extract-text", fields: {}, name: `brief-${c.runId}.txt`, type: "text/plain" }
    const mayRead = await ask("agencyAdmin", { ...brief, size: text.length })
    expect("the brief", await send(mayRead.json.pathname, text, mayRead.json.permission, "text/plain"), "stored")
    const read = await finish("agencyAdmin", mayRead.json.pathname, brief)
    expect("its text", String(read.json?.text).startsWith("A film about a lighthouse"), true)
    expect("and it was not kept", (await finish("agencyAdmin", mayRead.json.pathname, brief)).status, 400)
    if (text.length <= MAX_REQUEST_FILE_BYTES) problems.push("the brief was not large, so this proves nothing")
    return problems.length ? fail(problems.join("; ")) : pass("a 6 MB attachment and a 5 MB brief; 17 misuses refused")
  },
}

/** A name and a browser's word are claims. A real file whose claims are wrong is taken for what it is. */
const whatItIs: Check = {
  id: "files.what-it-is",
  says: "A photograph called .png and a PDF with no ending arrive, small or large, and open; one that is not what was permitted is not kept",
  check: async (c) => {
    const { token } = await guestInvite(c, "file-kind", "Still photography")
    const to = "/api/rfp/guest/upload"
    const problems: string[] = []
    const jpeg = (size: number) => {
      const b = new Uint8Array(size).fill(7)
      b.set([0xff, 0xd8, 0xff, 0xe0])
      return b
    }
    const pdfOf = (size: number) => {
      const b = new Uint8Array(size)
      b.set(new TextEncoder().encode(PDF))
      return b
    }
    const opens = async (what: string, url: string | undefined, ending: string) => {
      if (!url) return void problems.push(`${what}: no address came back`)
      c.manifest.blobUrls.push(url)
      if (!new URL(url).pathname.endsWith(ending)) problems.push(`${what} is stored without the ending ${ending}`)
      const res = await c.attemptAs(null, "GET", guestLink(token, url), undefined, LOG)
      if (res.status !== 200) problems.push(`${what} does not open (${res.status})`)
    }
    for (const [what, name, type, claimed, make, ending] of [
      ["a photograph called .png", `set-${c.runId}.png`, "image/jpeg", "image/png", jpeg, ".jpg"],
      ["a PDF with no ending", `quote-${c.runId}`, "application/pdf", "", pdfOf, ".pdf"],
    ] as const) {
      const form = new FormData()
      form.append("token", token)
      form.append("file", new Blob([make(2000) as BlobPart], { type: claimed }), name)
      const small = await c.attemptAs(null, "POST", to, form)
      if (!small.ok) problems.push(`${what}, small: ${small.status} ${small.json?.error}`)
      else await opens(`${what}, small,`, small.json.url, ending)

      // The browser has read the first bytes, so it asks for the true type (lib/upload-rules.ts).
      const body = make(5 * 1024 * 1024)
      const may = await c.attemptAs(null, "POST", "/api/uploads/permission", { to, fields: { token }, name, size: body.length, type })
      if (!may.ok) {
        problems.push(`${what}, large: permission answered ${may.status} ${may.json?.error}`)
        continue
      }
      await put(may.json.pathname, new Blob([body as BlobPart]), { access: "private", token: may.json.permission, contentType: may.json.contentType })
      const done = await c.attemptAs(null, "POST", "/api/uploads/finish", { to, fields: { token }, name, pathname: may.json.pathname })
      if (!done.ok) problems.push(`${what}, large: ${done.status} ${done.json?.error}`)
      else await opens(`${what}, large,`, done.json.url, ending)
    }
    // Permission for a photograph, used for something else that calls itself one.
    const may = await c.attemptAs(null, "POST", "/api/uploads/permission", { to, fields: { token }, name: "fake.jpg", size: 100, type: "image/jpeg" })
    const kept = await put(may.json.pathname, new Blob(["<html>"]), { access: "private", token: may.json.permission, contentType: "image/jpeg" })
    c.manifest.blobUrls.push(kept.url)
    const fake = () => c.attemptAs(null, "POST", "/api/uploads/finish", { to, fields: { token }, name: "fake.jpg", pathname: may.json.pathname })
    if ((await fake()).status !== 400 || !/did not arrive/.test((await fake()).json?.error ?? "")) problems.push("a page called .jpg was kept")
    return problems.length ? fail(problems.join("; ")) : pass("2 files, each small and large")
  },
}

export const FILE_CHECKS: Check[] = [bidAndDocuments, guestBid, materials, libraryAndInsurance, refusedInWords, largeFiles, whatItIs]
