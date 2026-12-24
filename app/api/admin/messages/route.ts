import { NextResponse } from "next/server"
import { createClient as createSupabaseClient } from "@supabase/supabase-js"
import { requireAdminRole } from "@/lib/api-auth"
import { isMissingColumn, isMissingTableOrFunction } from "@/lib/server/db-missing"

export const dynamic = "force-dynamic"

const COLUMNS = "id, created_at, name, email, phone, title, company_type, company_size, interested_product"
const PAGE = 100
type Row = { handled_at?: string | null; handled_by?: string | null } & Record<string, unknown>

function serverClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  return url && key ? createSupabaseClient(url, key, { auth: { persistSession: false } }) : null
}

/** Who handled each one, by name. The id of a person is not sent. */
async function withNames(service: NonNullable<ReturnType<typeof serverClient>>, rows: Row[]) {
  const ids = [...new Set(rows.map((r) => r.handled_by).filter((id): id is string => Boolean(id)))]
  const { data } = ids.length ? await service.from("profiles").select("id, display_name, full_name, email").in("id", ids) : { data: [] }
  const names = new Map((data ?? []).map((p) => [p.id as string, p.display_name?.trim() || p.full_name?.trim() || p.email]))
  return rows.map(({ handled_by, ...row }) => ({ ...row, handled_by_name: handled_by ? names.get(handled_by) ?? null : null }))
}

/** GET ?before=<created_at>: what people wrote through the contact form, newest first, a page at a time. */
export async function GET(request: Request) {
  const auth = await requireAdminRole()
  if (!auth.authorized) return auth.response

  const service = serverClient()
  if (!service) return NextResponse.json({ error: "The messages could not be loaded." }, { status: 500 })

  const before = new Date(new URL(request.url).searchParams.get("before") || NaN)
  const read = (columns: string) => {
    const query = service.from("contact_submissions").select(columns).order("created_at", { ascending: false }).limit(PAGE + 1)
    return Number.isNaN(before.getTime()) ? query : query.lt("created_at", before.toISOString())
  }
  let { data, error } = await read(`${COLUMNS}, company_name, message, handled_at, handled_by`)
  // Before migration 131 a message could not be marked.
  const canMark = !isMissingColumn(error)
  if (!canMark) ({ data, error } = await read(`${COLUMNS}, company_name, message`))
  // Before migration 128 the table had no message and no company name.
  if (isMissingColumn(error)) ({ data, error } = await read(COLUMNS))
  if (error) {
    console.error("[admin/messages] read failed", { code: error.code })
    return NextResponse.json({ error: "The messages could not be loaded." }, { status: 500 })
  }
  const rows = (data ?? []) as unknown as Row[]
  const messages = await withNames(service, rows.slice(0, PAGE))
  return NextResponse.json({ messages, more: rows.length > PAGE, can_mark: canMark }, { headers: { "Cache-Control": "private, no-store" } })
}

/** PATCH { id, handled }: marks a message as handled, or takes the mark away. The database keeps who and when. */
export async function PATCH(request: Request) {
  const auth = await requireAdminRole()
  if (!auth.authorized) return auth.response

  const body = (await request.json().catch(() => ({}))) as { id?: unknown; handled?: unknown }
  if (typeof body.id !== "string" || !/^[0-9a-f-]{36}$/i.test(body.id) || typeof body.handled !== "boolean") {
    return NextResponse.json({ error: "Choose the message to mark." }, { status: 400 })
  }
  // The person's own session: the function asks the database whether they are an administrator.
  const { data, error } = await auth.supabase.rpc("set_contact_handled", { p_id: body.id, p_handled: body.handled })
  if (error) {
    if (isMissingTableOrFunction(error)) return NextResponse.json({ error: "Marking messages is not enabled yet." }, { status: 503 })
    if (error.code === "42501") return NextResponse.json({ error: "Only an administrator can do that." }, { status: 403 })
    if (error.code === "P0002") return NextResponse.json({ error: "That message is not here any more. Refresh the page." }, { status: 404 })
    console.error("[admin/messages] mark failed", { code: error.code })
    return NextResponse.json({ error: "The mark was not saved. Please try again." }, { status: 500 })
  }
  const row = data as Row
  const service = serverClient()
  const [marked] = service ? await withNames(service, [row]) : [{ handled_at: row.handled_at, handled_by_name: null }]
  return NextResponse.json({ handled_at: marked.handled_at ?? null, handled_by_name: marked.handled_by_name })
}
