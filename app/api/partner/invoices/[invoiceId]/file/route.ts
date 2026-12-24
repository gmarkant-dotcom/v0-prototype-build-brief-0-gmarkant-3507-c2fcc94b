import { invoiceFileResponse, isId, readInvoice, refuse, vendorSession } from "@/lib/server/invoices/store"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/**
 * GET: the vendor's own invoice file. The caller's session must read the row, and the row's vendor must be
 * one of the caller's organizations. It keeps working after the relationship ends. Otherwise a plain 404.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ invoiceId: string }> }) {
  try {
    const { invoiceId } = await params
    const gate = await vendorSession()
    if (!gate.ok) return gate.response
    const invoice = isId(invoiceId) ? (await readInvoice(gate.value.client, invoiceId)).data : null
    const mine = invoice && gate.value.orgIds.some((id) => id === invoice.vendorOrgId) ? invoice : null
    return await invoiceFileResponse(mine, { userId: gate.value.userId, side: "vendor" })
  } catch (e) {
    console.error("[api/partner/invoices/file] GET", e instanceof Error ? e.name : "unknown")
    return refuse(500, "The file could not be opened.")
  }
}
