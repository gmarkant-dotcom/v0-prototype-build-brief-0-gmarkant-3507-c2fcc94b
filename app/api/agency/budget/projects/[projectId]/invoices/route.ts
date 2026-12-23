import { NextResponse } from "next/server"
import { budgetRouteProject, noStore, serverError } from "@/lib/server/budget/http"
import { readAgencyInvoices } from "@/lib/server/invoices/store"

export const dynamic = "force-dynamic"

/** GET: every invoice vendors sent on this project, with warnings and readings. { enabled: false } before 129. */
export async function GET(_req: Request, { params }: { params: Promise<{ projectId: string }> }) {
  try {
    const { projectId } = await params
    const gate = await budgetRouteProject(projectId)
    if (!gate.ok) return gate.response
    const { data, error } = await readAgencyInvoices(gate.value.session.client, gate.value.project)
    if (error) return serverError("invoices GET", error.code ?? "unknown")
    return NextResponse.json(data, { headers: noStore })
  } catch (e) {
    return serverError("invoices GET", e instanceof Error ? e.name : "unknown")
  }
}
