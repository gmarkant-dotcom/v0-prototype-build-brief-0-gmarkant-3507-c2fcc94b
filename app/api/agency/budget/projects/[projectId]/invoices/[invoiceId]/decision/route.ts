import { NextResponse } from "next/server"
import { centsToDecimalString, parseMoneyToCents } from "@/lib/budget/money"
import { formatInvoiceAmount, MAX_RETURN_REASON } from "@/lib/invoices/invoices"
import { budgetRouteProject, noStore, readJson, serverError } from "@/lib/server/budget/http"
import { invoiceAccepted, invoiceEvent, invoiceReturned } from "@/lib/server/invoices/notify"
import { agencyInvoice, invoiceDbError, invoiceFileState, isId, refuse } from "@/lib/server/invoices/store"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

const WORDS = {
  refused: "You can review only invoices on your own agency's projects.",
  conflict: "This invoice was already reviewed or withdrawn. Refresh to see where it stands.",
}

/**
 * POST { action: "accept", categoryId, budgetLineId?, amount } or { action: "return", reason }.
 *
 * accept_vendor_invoice() and return_vendor_invoice() (129) decide, each in one transaction: accepting
 * makes exactly one ledger entry, however often it is asked. The vendor is told only when this request was
 * the one that changed something.
 */
export async function POST(req: Request, { params }: { params: Promise<{ projectId: string; invoiceId: string }> }) {
  try {
    const { projectId, invoiceId } = await params
    const gate = await budgetRouteProject(projectId)
    if (!gate.ok) return gate.response
    const { session, project } = gate.value
    const { client } = session

    const found = await agencyInvoice(client, project, invoiceId)
    if (found.error) return invoiceDbError("decision", found.error, WORDS)
    if (!found.data) return refuse(404, "Not found")
    const invoice = found.data
    const body = await readJson(req)

    if (body.action === "return") {
      const reason = typeof body.reason === "string" ? body.reason.replace(/\u0000/g, "").trim() : ""
      if (!reason) return refuse(400, "Say why you are returning it. The vendor reads this.", "reason")
      if (reason.length > MAX_RETURN_REASON) return refuse(400, `The reason can be up to ${MAX_RETURN_REASON} characters.`, "reason")
      const { data, error } = await client.rpc("return_vendor_invoice", { p_invoice_id: invoice.id, p_reason: reason })
      if (error) return invoiceDbError("return", error, WORDS)
      const already = Boolean((data as { already?: boolean } | null)?.already)
      if (!already) await invoiceReturned(client, await invoiceEvent(client, invoice, session.userId), reason)
      return NextResponse.json({ status: "returned", already }, { headers: noStore })
    }

    if (body.action !== "accept") return refuse(400, "Choose to accept or to return the invoice.")
    if (!isId(body.categoryId)) return refuse(400, "Choose a category.", "category")
    if (body.budgetLineId != null && !isId(body.budgetLineId)) return refuse(400, "Choose a line of that category.", "line")
    const amount = parseMoneyToCents(typeof body.amount === "string" ? body.amount : "")
    if (!amount.ok || amount.cents !== invoice.amountCents) {
      return refuse(400, `The vendor's invoice is for ${formatInvoiceAmount(invoice.amountCents)}. Confirm that amount, or return the invoice with a reason.`, "amount")
    }
    if (invoice.status === "submitted") {
      const file = await invoiceFileState(invoice)
      if (file === "unknown") return refuse(503, "The file store could not be reached, so the invoice was not accepted. Try again.", "storage_unavailable")
      if (file === "missing") return refuse(409, "The file of this invoice is missing. Return it and ask the vendor to send it again.", "file_missing")
    }
    const { data, error } = await client.rpc("accept_vendor_invoice", {
      p_invoice_id: invoice.id,
      p_category_id: body.categoryId,
      p_budget_line_id: body.budgetLineId ?? null,
      p_amount: centsToDecimalString(amount.cents),
    })
    if (error?.code === "22023") return refuse(400, "Choose a current category of this budget, and a line of that category.", "category")
    if (error) return invoiceDbError("accept", error, WORDS)
    const result = data as { already: boolean; ledger_entry_id: string | null; milestone_moved: boolean }
    if (!result.already) await invoiceAccepted(client, await invoiceEvent(client, invoice, session.userId))
    return NextResponse.json(
      { status: "accepted", already: result.already, ledgerEntryId: result.ledger_entry_id, milestoneMoved: result.milestone_moved },
      { headers: noStore }
    )
  } catch (e) {
    return serverError("invoice decision POST", e instanceof Error ? e.name : "unknown")
  }
}
