import { createHash } from "node:crypto"
import { del, put } from "@vercel/blob"
import { NextResponse } from "next/server"
import { cleanFileName } from "@/lib/budget/feeder/file-type"
import { EXTENSION_FOR, type FeederContentType } from "@/lib/budget/feeder/constants"
import { feederBlobPath } from "@/lib/budget/feeder/storage"
import { checkClaim } from "@/lib/invoices/invoices"
import { invoiceEvent, invoiceSubmitted } from "@/lib/server/invoices/notify"
import { checkUploadFile, uploadLimitBytes, uploadLimitText } from "@/lib/upload-rules"
import {
  awardedPartnership,
  documentIdFor,
  findInvoiceByDocument,
  invoiceDbError,
  invoiceNoStore,
  invoicesSwitchedOn,
  isId,
  notEnabled,
  readInvoice,
  readVendorInvoices,
  refuse,
  submitInvoice,
  vendorSession,
} from "@/lib/server/invoices/store"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

const NOT_YOURS = "You can send an invoice only for work that was awarded to your company."

/**
 * GET ?projectId=: the vendor's own invoices and the work it may invoice, on one project or on all.
 * { enabled: false } before migration 129. Nothing about the agency's budget, another vendor, the AI's
 * reading or a warning is in the answer.
 */
export async function GET(req: Request) {
  try {
    const gate = await vendorSession()
    if (!gate.ok) return gate.response
    const projectId = new URL(req.url).searchParams.get("projectId")
    if (projectId && !isId(projectId)) return refuse(400, "That is not a project.")
    const { data, error } = await readVendorInvoices(gate.value, projectId)
    if (error) {
      console.error("[api/partner/invoices] GET", { code: error.code })
      return refuse(500, "Your invoices could not be loaded.")
    }
    return NextResponse.json(data, { headers: invoiceNoStore })
  } catch (e) {
    console.error("[api/partner/invoices] GET", e instanceof Error ? e.name : "unknown")
    return refuse(500, "Your invoices could not be loaded.")
  }
}

/**
 * POST (multipart): send one invoice. The file is checked by content, stored privately under the agency's
 * own folder (ruling 8), and then submit_vendor_invoice() (129) decides whether the caller may send it.
 * If the row is refused the file is removed. Nothing here writes to the agency's budget.
 * `sendId` is made by the form when it opens: the same sending twice is one invoice, told about once.
 */
export async function POST(req: Request) {
  try {
    const gate = await vendorSession()
    if (!gate.ok) return gate.response
    const session = gate.value

    // 129 first: no byte is stored for a feature that is not switched on.
    const on = await invoicesSwitchedOn(session.client)
    if (on.error) return invoiceDbError("submit probe", on.error, { refused: NOT_YOURS, conflict: NOT_YOURS })
    if (!on.enabled) return notEnabled()
    if (!process.env.BLOB_READ_WRITE_TOKEN) return refuse(503, "File storage is unavailable right now.", "storage_unavailable")

    if (Number(req.headers.get("content-length") ?? "0") > uploadLimitBytes("invoice") + 64 * 1024) {
      return refuse(413, `The file is larger than ${uploadLimitText("invoice")}.`, "too_large")
    }
    const form = await req.formData().catch(() => null)
    const file = form?.get("file")
    if (!form || !file || typeof file === "string") return refuse(400, "Choose the invoice file.", "file")
    const text = (name: string) => {
      const v = form.get(name)
      return typeof v === "string" && v.trim() ? v.trim() : null
    }

    const projectId = text("projectId")?.toLowerCase() ?? null
    const partnershipId = text("partnershipId")
    const milestoneId = text("milestoneId")
    const correctsInvoiceId = text("correctsInvoiceId")
    const sendId = text("sendId")
    if (sendId !== null && !isId(sendId)) return refuse(400, "Reload the page and send the invoice again.", "sendId")
    if (!isId(projectId) || [partnershipId, milestoneId, correctsInvoiceId].some((v) => v !== null && !isId(v))) {
      return refuse(400, "Choose the project this invoice is for.", "project")
    }
    const claim = checkClaim({ amount: text("amount"), invoiceNumber: text("invoiceNumber"), invoiceDate: text("invoiceDate"), note: text("note") })
    if (!claim.ok) return refuse(400, claim.message, claim.field)

    const checked = await checkUploadFile(file, "invoice")
    if (!checked.ok) return refuse(file.size > uploadLimitBytes("invoice") ? 413 : 400, checked.message, "file")
    const bytes = new Uint8Array(await file.arrayBuffer())
    const fileName = cleanFileName(checked.name) || "Invoice"

    const award = await awardedPartnership(session, projectId, partnershipId)
    if (award.error) return invoiceDbError("submit award", award.error, { refused: NOT_YOURS, conflict: NOT_YOURS })
    if (!award.data) return refuse(403, NOT_YOURS, "refused")

    const sha256 = createHash("sha256").update(bytes).digest("hex")
    const documentId = documentIdFor(session.userId, sendId, [projectId, award.data.id, sha256, claim.claim, milestoneId, correctsInvoiceId])
    const alreadySent = (invoiceId: string) => NextResponse.json({ invoiceId, already: true }, { headers: invoiceNoStore })
    if (sendId) {
      const before = await findInvoiceByDocument(session.client, documentId)
      if (before.invoiceId) return alreadySent(before.invoiceId)
    }
    const blobPath = feederBlobPath(award.data.leadOrgId, projectId, documentId, sha256, EXTENSION_FOR[checked.type as FeederContentType])
    try {
      // The path names the content, so a second click can only write the same file again.
      await put(blobPath, Buffer.from(bytes), { access: "private", contentType: checked.type, addRandomSuffix: false, allowOverwrite: sendId !== null })
    } catch (e) {
      console.error("[api/partner/invoices] put", { error: e instanceof Error ? e.name : "unknown" })
      return refuse(503, "The file could not be stored. Try again.", "storage_unavailable")
    }

    let sent: Awaited<ReturnType<typeof submitInvoice>>
    try {
      sent = await submitInvoice(session.client, {
        projectId,
        partnershipId: award.data.id,
        documentId,
        fileName,
        blobPath,
        sha256,
        contentType: checked.type,
        byteSize: bytes.length,
        claim: claim.claim,
        milestoneId,
        correctsInvoiceId,
      })
    } catch {
      sent = { invoiceId: null, error: { code: "" } }
    }

    let invoiceId = sent.invoiceId
    if (!invoiceId) {
      // No code means the answer was lost, not that the row was refused: look before removing the file. With
      // a sendId the refusal can also mean that the other click was first, and the file is that one's.
      const landed = sent.error?.code && !sendId ? { known: true, invoiceId: null } : await findInvoiceByDocument(session.client, documentId)
      if (landed.invoiceId && sent.error?.code) return alreadySent(landed.invoiceId)
      invoiceId = landed.invoiceId
      if (!invoiceId) {
        if (!landed.known) console.error("[api/partner/invoices] file kept, the row is unknown", { documentId })
        else {
          await del(blobPath).catch((e: unknown) =>
            console.error("[api/partner/invoices] refused file not removed", { documentId, error: e instanceof Error ? e.name : "unknown" })
          )
        }
        return invoiceDbError("submit", sent.error ?? { code: "" }, {
          refused: NOT_YOURS,
          conflict: "A corrected invoice can follow only a returned one, and only once. Refresh to see where it stands.",
        })
      }
    }

    const invoice = await readInvoice(session.client, invoiceId)
    if (invoice.data) {
      await invoiceSubmitted(session.client, await invoiceEvent(session.client, invoice.data, session.userId, award.projectName), correctsInvoiceId !== null)
    } else {
      console.error("[api/partner/invoices] sent, but nobody was told", { invoiceId })
    }
    return NextResponse.json({ invoiceId, status: "submitted" }, { status: 201, headers: invoiceNoStore })
  } catch (e) {
    console.error("[api/partner/invoices] POST", e instanceof Error ? e.name : "unknown")
    return refuse(500, "The invoice was not sent. Please try again.")
  }
}
