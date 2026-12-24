import { NextResponse } from "next/server"
import { createClient as createSupabaseClient } from "@supabase/supabase-js"
import { requireAdminRole } from "@/lib/api-auth"
import { isMissingColumn } from "@/lib/server/db-missing"

export const dynamic = "force-dynamic"

const COLUMNS = "id, created_at, name, email, phone, title, company_type, company_size, interested_product"
const PAGE = 100

/** GET ?before=<created_at>: what people wrote through the contact form, newest first, a page at a time. */
export async function GET(request: Request) {
  const auth = await requireAdminRole()
  if (!auth.authorized) return auth.response

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) return NextResponse.json({ error: "The messages could not be loaded." }, { status: 500 })
  const service = createSupabaseClient(url, key, { auth: { persistSession: false } })

  const before = new Date(new URL(request.url).searchParams.get("before") || NaN)
  const read = (columns: string) => {
    const query = service.from("contact_submissions").select(columns).order("created_at", { ascending: false }).limit(PAGE + 1)
    return Number.isNaN(before.getTime()) ? query : query.lt("created_at", before.toISOString())
  }
  let { data, error } = await read(`${COLUMNS}, company_name, message`)
  // Before migration 128 the table had no message and no company name.
  if (isMissingColumn(error)) ({ data, error } = await read(COLUMNS))
  if (error) {
    console.error("[admin/messages] read failed", { code: error.code })
    return NextResponse.json({ error: "The messages could not be loaded." }, { status: 500 })
  }
  const rows = data ?? []
  return NextResponse.json({ messages: rows.slice(0, PAGE), more: rows.length > PAGE }, { headers: { "Cache-Control": "private, no-store" } })
}
