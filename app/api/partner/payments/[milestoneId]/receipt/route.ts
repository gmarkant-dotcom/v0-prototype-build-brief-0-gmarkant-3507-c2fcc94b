import { NextResponse } from "next/server"
import { createClient } from "@/lib/supabase/server"
import type { ReceiptFields } from "@/lib/payment-receipt"
import { isMissingTableOrFunction } from "@/lib/server/db-missing"

export const dynamic = "force-dynamic"

const noStore = { "Cache-Control": "private, no-store, no-cache, must-revalidate" } as const

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * POST { received: true | false }. The vendor says a payment was received, or takes that back.
 *
 * set_payment_received() (migration 128) decides who may: a member of the milestone's own vendor, on a
 * project awarded to it. It writes the vendor's own record and never the agency's. Sends nothing. The
 * answer is what the database now holds.
 */
export async function POST(req: Request, { params }: { params: Promise<{ milestoneId: string }> }) {
  try {
    const { milestoneId } = await params
    const supabase = await createClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: noStore })

    const { data: profile, error: profileErr } = await supabase
      .from("profiles")
      .select("role, active_role")
      .eq("id", user.id)
      .single()
    if (profileErr || (profile?.role !== "partner" && profile?.active_role !== "partner")) {
      return NextResponse.json({ error: "Vendors only" }, { status: 403, headers: noStore })
    }

    const body = (await req.json().catch(() => ({}))) as { received?: unknown }
    if (!UUID.test(milestoneId) || typeof body?.received !== "boolean") {
      return NextResponse.json({ error: "Say whether the payment was received." }, { status: 400, headers: noStore })
    }

    const { data, error } = await supabase.rpc("set_payment_received", {
      p_milestone_id: milestoneId,
      p_received: body.received,
    })
    if (error) {
      console.error("[api/partner/payments/receipt] POST", { code: error.code })
      if (isMissingTableOrFunction(error)) {
        return NextResponse.json({ error: "Confirming a payment is not switched on yet." }, { status: 503, headers: noStore })
      }
      if (error.code === "42501") {
        return NextResponse.json(
          { error: "You can confirm only your own payments, on work awarded to you." },
          { status: 403, headers: noStore }
        )
      }
      return NextResponse.json({ error: "That was not saved. Please try again." }, { status: 500, headers: noStore })
    }

    const kept = (data ?? {}) as { confirmed_at?: string | null; confirmed_amount?: unknown; confirmed_currency?: string | null }
    const answer: ReceiptFields = {
      receipt_confirmed_at: kept.confirmed_at ?? null,
      receipt_confirmed: kept.confirmed_at && kept.confirmed_amount != null && kept.confirmed_currency
        ? { amount: Number(kept.confirmed_amount), currency: kept.confirmed_currency }
        : null,
    }
    return NextResponse.json(answer, { headers: noStore })
  } catch (e) {
    console.error("[api/partner/payments/receipt] POST", e instanceof Error ? e.message : String(e))
    return NextResponse.json({ error: "That was not saved. Please try again." }, { status: 500, headers: noStore })
  }
}
