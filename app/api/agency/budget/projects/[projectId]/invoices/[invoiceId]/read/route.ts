import { NextResponse } from "next/server"
import { agencyEntitlementId, canUseAgencyAi } from "@/lib/entitlements"
import { checkUsageLimit, incrementAiAnalysis, usageLimitResponse } from "@/lib/usage-tracking"
import { MAX_ATTEMPTS } from "@/lib/budget/feeder/constants"
import { sniffContentType } from "@/lib/budget/feeder/file-type"
import { centsToDecimalString } from "@/lib/budget/money"
import { invoiceReadErrorText, type InvoiceReading } from "@/lib/invoices/invoices"
import { parseInvoiceAnswer } from "@/lib/invoices/reading"
import { extractionChart } from "@/lib/server/budget/feeder"
import { budgetRouteProject, failureResponse, noStore, serverError } from "@/lib/server/budget/http"
import { checkPages } from "@/lib/server/budget/pdf-pages"
import { readInvoiceFile } from "@/lib/server/invoices/read-model"
import { agencyInvoice, invoiceDbError, isStaleReading, readInvoiceBytes, readReading, refuse, toReading } from "@/lib/server/invoices/store"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"
export const maxDuration = 300

const WORDS = { refused: "You can read only invoices on your own agency's projects.", conflict: "This invoice is already being read. Refresh in a moment." }

/**
 * POST: a person at the agency asks the AI to read one waiting invoice. It never runs by itself.
 *
 * The same order and protections as the feeder's extract route: gate, plan, quota and categories first, so
 * a refusal costs nothing; then the claim; then the file, its path and its type again, its pages; then one
 * model call with no tools and a fixed schema, counted once. The answer is stored as a SUGGESTION next to
 * the invoice. It cannot accept, and cannot touch the vendor's claim. An invoice is read successfully once:
 * asking again returns the stored reading. Nothing from the file or the answer is logged.
 */
export async function POST(_req: Request, { params }: { params: Promise<{ projectId: string; invoiceId: string }> }) {
  const where = "invoice read"
  try {
    const { projectId, invoiceId } = await params
    const gate = await budgetRouteProject(projectId)
    if (!gate.ok) return gate.response
    const { session, project } = gate.value
    const { client } = session

    const found = await agencyInvoice(client, project, invoiceId)
    if (found.error) return invoiceDbError(where, found.error, WORDS)
    if (!found.data) return refuse(404, "Not found")
    const invoice = found.data

    const before = await readReading(client, invoice.id)
    if (before.error) return invoiceDbError(where, before.error, WORDS)
    if (before.data?.state === "read") return NextResponse.json({ reading: toReading(before.data), already: true }, { headers: noStore })
    if (invoice.status !== "submitted") return refuse(409, "Only an invoice that waits for review can be read.", "changed")
    if (before.data?.state === "reading" && !isStaleReading(before.data)) return refuse(409, WORDS.conflict, "already_reading")
    if (before.data && before.data.attempts >= MAX_ATTEMPTS) {
      return refuse(409, `This file was tried ${MAX_ATTEMPTS} times and could not be read. Fill it in yourself.`, "too_many_attempts")
    }

    const { data: profile } = await client.from("profiles").select("id").eq("id", session.userId).maybeSingle()
    if (!(await canUseAgencyAi(profile ? {} : null, session.userId, client))) return refuse(403, "Reading invoices is not included in your plan.", "ai_not_entitled")
    if (!process.env.ANTHROPIC_API_KEY || !process.env.BLOB_READ_WRITE_TOKEN) return refuse(503, invoiceReadErrorText("ai_unavailable"), "ai_unavailable")
    const entitlementId = await agencyEntitlementId(session.userId, client)
    const usage = await checkUsageLimit(entitlementId, client, "ai_analyses")
    if (!usage.allowed) {
      const body = await usageLimitResponse(usage).json()
      return NextResponse.json({ ...body, code: "usage_limit_reached" }, { status: 402, headers: noStore })
    }
    const chart = await extractionChart(client, project)
    if (!chart.ok) return failureResponse(chart, `${where} chart`)
    if (chart.data.categories.length === 0) return refuse(409, invoiceReadErrorText("no_categories"), "no_categories")

    // The claim. Two clicks at once: one inserts or moves the row, the other finds it taken.
    const attempt = (before.data?.attempts ?? 0) + 1
    const start = { state: "reading", error_code: null, attempts: attempt, started_at: new Date().toISOString(), finished_at: null, requested_by: session.userId }
    const claimed = before.data
      ? await client
          .from("vendor_invoice_readings")
          .update(start)
          .eq("invoice_id", invoice.id)
          .eq("attempts", before.data.attempts)
          .eq("state", before.data.state)
          .select("invoice_id")
      : await client.from("vendor_invoice_readings").insert({ invoice_id: invoice.id, ...start }).select("invoice_id")
    if (claimed.error?.code === "23505" || (!claimed.error && !claimed.data?.length)) return refuse(409, WORDS.conflict, "already_reading")
    if (claimed.error) return invoiceDbError(`${where} claim`, claimed.error, WORDS)

    // Only this attempt may write its answer: a later attempt that took over is left alone.
    const finish = (values: Record<string, unknown>) =>
      client
        .from("vendor_invoice_readings")
        .update({ ...values, finished_at: new Date().toISOString() })
        .eq("invoice_id", invoice.id)
        .eq("state", "reading")
        .eq("attempts", attempt)
        .select("invoice_id")
    const failed = async (code: string) => {
      const { error } = await finish({ state: "failed", error_code: code })
      if (error) console.error(`[invoices] ${where} finish`, { code: error.code })
      return refuse(422, invoiceReadErrorText(code), code)
    }

    let bytes: Uint8Array | null
    try {
      bytes = await readInvoiceBytes(invoice)
    } catch (e) {
      console.error(`[invoices] ${where} get`, { error: e instanceof Error ? e.name : "unknown" })
      return failed("storage_unavailable")
    }
    const contentType = bytes ? sniffContentType(bytes) : null
    if (!bytes || !contentType || contentType !== invoice.contentType) return failed("file_missing")
    const pages = await checkPages(bytes, contentType)
    if (!pages.ok) return failed(pages.code)

    let raw: unknown
    try {
      raw = await readInvoiceFile({ bytes, contentType, categories: chart.data.categories, lines: chart.data.lines, signal: AbortSignal.timeout(240_000) })
    } catch (e) {
      // Name only: an AI SDK error can carry the model's text.
      console.error(`[invoices] ${where} model`, { error: e instanceof Error ? e.name : "unknown" })
      return failed(e instanceof Error && e.name === "AI_NoObjectGeneratedError" ? "unreadable_answer" : "ai_unavailable")
    }
    // The model answered: that is one analysis, whatever the answer is worth.
    await incrementAiAnalysis(entitlementId, client)
    const parsed = parseInvoiceAnswer(raw, chart.data)
    if (!parsed.ok) return failed(parsed.code)

    const r: InvoiceReading = parsed.reading
    const saved = await finish({
      state: "read",
      error_code: null,
      amount: r.amountCents === null ? null : centsToDecimalString(r.amountCents),
      currency: r.currency,
      invoice_number: r.invoiceNumber,
      invoice_date: r.invoiceDate,
      category_id: r.categoryId,
      budget_line_id: r.budgetLineId,
      confidence: r.confidence,
      reasoning: r.reasoning,
    })
    if (saved.error || !saved.data?.length) {
      console.error(`[invoices] ${where} save`, { code: saved.error?.code ?? "taken over" })
      return failed("save_failed")
    }
    return NextResponse.json({ reading: r, already: false }, { headers: noStore })
  } catch (e) {
    return serverError(`${where} POST`, e instanceof Error ? e.name : "unknown")
  }
}
