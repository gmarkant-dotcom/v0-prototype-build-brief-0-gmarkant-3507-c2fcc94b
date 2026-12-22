import type { SupabaseClient } from "@supabase/supabase-js"

/**
 * Every partner_status_updates row for the given projects or partnerships, newest first, resolved rows
 * included, with the CALLER'S SESSION client.
 *
 * Read in pages because the database API returns at most 1000 rows per request and says nothing when it
 * cuts a list short: an assignment whose latest update fell past the cut would show the wrong status.
 * It is all or nothing for the same reason. If any page fails the result is an error, never a part.
 */

export type StatusUpdateRow = {
  id: string
  project_assignment_id: string
  project_id: string
  partnership_id: string
  status: string
  budget_status: string
  completion_pct: number
  notes: string | null
  is_resolved: boolean
  created_at: string
}

const COLUMNS =
  "id, project_assignment_id, project_id, partnership_id, status, budget_status, completion_pct, notes, is_resolved, created_at"

const PAGE_SIZE = 1000

export async function readStatusUpdates(
  client: SupabaseClient,
  column: "project_id" | "partnership_id",
  ids: readonly string[]
): Promise<{ data: StatusUpdateRow[]; error: { code?: string; message: string } | null }> {
  if (ids.length === 0) return { data: [], error: null }

  const rows: StatusUpdateRow[] = []
  for (;;) {
    // Newest first with id as the tie-break: a row added between two pages repeats one, it never skips one.
    const { data, error, count } = await client
      .from("partner_status_updates")
      .select(COLUMNS, { count: "exact" })
      .in(column, [...ids])
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(rows.length, rows.length + PAGE_SIZE - 1)
    if (error) return { data: [], error }

    const page = (data || []) as unknown as StatusUpdateRow[]
    rows.push(...page)
    // Stop on the count, not on a short page: the server's own cap may be below PAGE_SIZE.
    if (page.length === 0 || (count !== null && rows.length >= count)) return { data: rows, error: null }
  }
}
