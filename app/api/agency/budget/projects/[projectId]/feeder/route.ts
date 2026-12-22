import { NextResponse } from "next/server"
import { listIngests } from "@/lib/server/budget/feeder"
import { budgetRouteProject, failureResponse, noStore, serverError } from "@/lib/server/budget/http"

export const dynamic = "force-dynamic"

type Ctx = { params: Promise<{ projectId: string }> }

/**
 * GET: the feeder's state for this project. { enabled: false, ingests: [] } before migration 123, so
 * the Documents tab can say "not enabled yet" instead of an error. Agency only (the budget gate:
 * 401 / 402 / 403 / 404), and the ingest rows themselves only through 123's paid-lead-agency policy.
 * No hash, path or uploader is returned.
 */
export async function GET(_req: Request, { params }: Ctx) {
  try {
    const { projectId } = await params
    const gate = await budgetRouteProject(projectId)
    if (!gate.ok) return gate.response
    const { session, project } = gate.value
    const ingests = await listIngests(session.client, project)
    if (!ingests.ok) {
      if (ingests.kind === "disabled") return NextResponse.json({ enabled: false, ingests: [] }, { headers: noStore })
      return failureResponse(ingests, "feeder GET")
    }
    return NextResponse.json({ enabled: true, ingests: ingests.data }, { headers: noStore })
  } catch (e) {
    return serverError("feeder GET", e)
  }
}
