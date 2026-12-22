import { NextResponse } from "next/server"
import { z } from "zod"
import { reviewEntry } from "@/lib/server/budget/feeder"
import { budgetResponse, budgetRouteProject, noStore, readJson, serverError } from "@/lib/server/budget/http"

export const dynamic = "force-dynamic"

type Ctx = { params: Promise<{ projectId: string; entryId: string }> }

const bodySchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("accept") }).strict(),
  z.object({ action: z.literal("recategorise"), categoryId: z.string().uuid(), budgetLineId: z.string().uuid().nullable() }).strict(),
  z.object({ action: z.literal("reject"), reason: z.string().trim().min(1).max(1000) }).strict(),
  z.object({ action: z.literal("keep_both") }).strict(),
  z.object({ action: z.literal("link_refund"), refundOf: z.string().uuid() }).strict(),
])

/**
 * POST: one review decision on one ledger entry. AGENCY ONLY (the budget gate, then 123's guard,
 * which also requires a person of the project's PAID lead agency for accept and reject).
 *
 *   accept                       needs_review -> accepted (ruling 2: a person decides)
 *   recategorise categoryId, budgetLineId
 *                                any non-rejected entry; original_category_id stays frozen (ruling 3)
 *   reject reason                needs_review -> rejected, as an R2 void (kept, excluded from Actual)
 *   keep_both                    clears a suspected-duplicate flag ("void this one" is the void route)
 *   link_refund refundOf         ruling 6: links a negative entry to its original, once
 *
 * The body is a fixed schema; unknown keys are refused. Nothing else about the entry can change here.
 */
export async function POST(req: Request, { params }: Ctx) {
  try {
    const { projectId, entryId } = await params
    const gate = await budgetRouteProject(projectId)
    if (!gate.ok) return gate.response
    const { session, project } = gate.value
    const parsed = bodySchema.safeParse(await readJson(req))
    if (!parsed.success) return NextResponse.json({ error: "That review action was not understood." }, { status: 400, headers: noStore })
    return budgetResponse(await reviewEntry(session.client, project, entryId, parsed.data), "entry", "ledger review POST")
  } catch (e) {
    return serverError("ledger review POST", e instanceof Error ? e.name : "unknown")
  }
}
