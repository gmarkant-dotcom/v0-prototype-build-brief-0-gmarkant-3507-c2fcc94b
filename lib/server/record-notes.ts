/**
 * The agency's own notes on a payment and on an assignment (migration 131).
 *
 * The vendor reads the whole payment row and the whole assignment row, so a note cannot live there. 131
 * keeps it in a table beside each, with a rule for the agency's members only, and empties the old column.
 *
 * Works before and after 131. While the table is missing, notes are read from and written to the old
 * column, as before. That fallback can go once 131 is applied everywhere.
 */
import type { SupabaseClient } from "@supabase/supabase-js"
import { isMissingTableOrFunction } from "@/lib/server/db-missing"

const PLACES = {
  payment: { table: "payment_milestone_private", key: "milestone_id", parent: "payment_milestones" },
  assignment: { table: "project_assignment_private", key: "assignment_id", parent: "project_assignments" },
} as const

export type NoteKind = keyof typeof PLACES
type DbError = { code?: string; message: string }

const CHUNK = 100

/**
 * Each row's `notes`, from where the note now lives. Give it the AGENCY's rows only: before 131 the row's
 * own column is the answer, and a vendor must never be handed that.
 */
export async function withRecordNotes<T extends Record<string, unknown>>(
  client: SupabaseClient,
  kind: NoteKind,
  rows: readonly T[]
): Promise<{ rows: (T & { notes: string | null })[]; error: DbError | null }> {
  const { table, key } = PLACES[kind]
  const own = (r: T) => (typeof r.notes === "string" && r.notes ? r.notes : null)
  const legacy = () => rows.map((r) => ({ ...r, notes: own(r) }))
  const ids = [...new Set(rows.map((r) => String(r.id)))]
  const found = new Map<string, string>()
  for (let i = 0; i < ids.length; i += CHUNK) {
    const { data, error } = await client.from(table).select(`${key}, notes`).in(key, ids.slice(i, i + CHUNK))
    if (error) return { rows: legacy(), error: isMissingTableOrFunction(error) ? null : { code: error.code, message: error.message } }
    for (const row of (data ?? []) as unknown as Record<string, string>[]) found.set(String(row[key]), row.notes)
  }
  return { rows: rows.map((r) => ({ ...r, notes: found.get(String(r.id)) ?? own(r) })), error: null }
}

/** Saves a note, or removes it when it is empty. */
export async function writeRecordNote(
  client: SupabaseClient,
  kind: NoteKind,
  id: string,
  notes: string | null
): Promise<{ error: DbError | null }> {
  const { table, key, parent } = PLACES[kind]
  const text = notes?.trim() || null
  const { error } = text
    ? await client.from(table).upsert({ [key]: id, notes: text, updated_at: new Date().toISOString() }, { onConflict: key })
    : await client.from(table).delete().eq(key, id)
  if (!isMissingTableOrFunction(error)) return { error }
  const { error: before131 } = await client.from(parent).update({ notes: text }).eq("id", id)
  return { error: before131 }
}

/** For a row that is about to be sent to a vendor. */
export function withoutNotes<T extends Record<string, unknown>>(row: T): Omit<T, "notes"> {
  const { notes: _private, ...rest } = row
  return rest
}
