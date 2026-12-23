import { NextResponse } from "next/server"
import { invoiceEvent, invoiceWithdrawn } from "@/lib/server/invoices/notify"
import { invoiceDbError, invoiceNoStore, isId, readInvoice, refuse, vendorSession } from "@/lib/server/invoices/store"
import { readVendorProjects } from "@/lib/server/vendor-projects"

export const dynamic = "force-dynamic"

/** POST: the vendor takes back an invoice nobody has reviewed yet. withdraw_vendor_invoice() (129) decides. */
export async function POST(_req: Request, { params }: { params: Promise<{ invoiceId: string }> }) {
  try {
    const { invoiceId } = await params
    const gate = await vendorSession()
    if (!gate.ok) return gate.response
    const { client, userId, orgIds } = gate.value
    if (!isId(invoiceId)) return refuse(404, "Not found")

    const { data, error } = await client.rpc("withdraw_vendor_invoice", { p_invoice_id: invoiceId })
    if (error) {
      return invoiceDbError("withdraw", error, {
        refused: "You can withdraw only your own invoices.",
        conflict: "This invoice was already reviewed, so it can no longer be withdrawn.",
      })
    }
    const result = data as { status: string; already: boolean }
    if (!result.already) {
      const invoice = await readInvoice(client, invoiceId)
      if (invoice.data) {
        const projects = await readVendorProjects(client, orgIds, [invoice.data.projectId])
        await invoiceWithdrawn(client, await invoiceEvent(client, invoice.data, userId, projects.data[0]?.name))
      }
    }
    return NextResponse.json({ status: result.status, already: result.already }, { headers: invoiceNoStore })
  } catch (e) {
    console.error("[api/partner/invoices/withdraw] POST", e instanceof Error ? e.name : "unknown")
    return refuse(500, "That was not saved. Please try again.")
  }
}
