import { listMoneyHistory } from "@/lib/server/budget/history"
import { budgetResponse, budgetRouteProject, serverError } from "@/lib/server/budget/http"

export const dynamic = "force-dynamic"

/** GET: who changed which amount on this project, newest first, 50 at a time. ?before=<id> for older ones. */
export async function GET(req: Request, { params }: { params: Promise<{ projectId: string }> }) {
  try {
    const { projectId } = await params
    const gate = await budgetRouteProject(projectId)
    if (!gate.ok) return gate.response
    const { session, project } = gate.value
    const before = new URL(req.url).searchParams.get("before")
    return budgetResponse(await listMoneyHistory(session.client, project, before === null ? null : Number(before)), "history", "history GET")
  } catch (e) {
    return serverError("history GET", e)
  }
}
