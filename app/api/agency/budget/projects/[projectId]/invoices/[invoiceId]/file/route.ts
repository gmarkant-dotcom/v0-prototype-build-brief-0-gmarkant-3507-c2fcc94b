import { budgetRouteProject, serverError } from "@/lib/server/budget/http"
import { agencyInvoice, invoiceFileResponse } from "@/lib/server/invoices/store"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** GET: one vendor invoice file, for viewing. The budget gate, then the row on THIS project. Otherwise 404. */
export async function GET(_req: Request, { params }: { params: Promise<{ projectId: string; invoiceId: string }> }) {
  try {
    const { projectId, invoiceId } = await params
    const gate = await budgetRouteProject(projectId)
    if (!gate.ok) return gate.response
    const { session, project } = gate.value
    return await invoiceFileResponse((await agencyInvoice(session.client, project, invoiceId)).data, { userId: session.userId, side: "agency" })
  } catch (e) {
    return serverError("invoice file GET", e instanceof Error ? e.name : "unknown")
  }
}
