/**
 * The agency's private notes, before and after migration 131. No network.
 * Run with: npx -y tsx lib/server/record-notes.test.ts
 */
import assert from "node:assert/strict"
import type { SupabaseClient } from "@supabase/supabase-js"
import { withRecordNotes, withoutNotes, writeRecordNote } from "./record-notes"

type Answer = { data?: unknown; error: { code: string; message: string } | null }

/** A stand-in for the database client. Every call is recorded with its table. */
function fake(answers: Record<string, Answer>) {
  const calls: unknown[][] = []
  const client = {
    from(table: string) {
      const answer = answers[table] ?? { data: [], error: null }
      const step = (name: string) => (...args: unknown[]) => {
        calls.push([table, name, ...args])
        return chain
      }
      const chain: Record<string, unknown> = { then: (ok: (a: Answer) => unknown) => Promise.resolve(answer).then(ok) }
      for (const name of ["select", "in", "eq", "upsert", "delete", "update"]) chain[name] = step(name)
      return chain
    },
  }
  return { client: client as unknown as SupabaseClient, calls }
}

const MISSING = { error: { code: "PGRST205", message: "x" } }

async function main() {
  // After 131: the note comes from the private table.
  const after = fake({ payment_milestone_private: { data: [{ milestone_id: "a", notes: "kept" }], error: null } })
  const read = await withRecordNotes(after.client, "payment", [{ id: "a", notes: null }, { id: "b", notes: null }])
  assert.deepEqual([read.rows.map((r) => r.notes), read.error], [["kept", null], null])

  // Before 131: the row's own column, and no error.
  const before = await withRecordNotes(fake({ payment_milestone_private: MISSING }).client, "payment", [{ id: "a", notes: "old" }])
  assert.deepEqual([before.rows[0].notes, before.error], ["old", null])

  // A real failure is reported, and the rows still come back.
  const broken = await withRecordNotes(
    fake({ project_assignment_private: { error: { code: "57014", message: "timeout" } } }).client, "assignment", [{ id: "a", notes: null }])
  assert.deepEqual([broken.rows.length, broken.error?.code], [1, "57014"])

  // A write goes to the private table and never touches the row the vendor reads.
  const saved = fake({})
  assert.equal((await writeRecordNote(saved.client, "payment", "a", " margin ")).error, null)
  assert.equal(saved.calls.every(([t]) => t === "payment_milestone_private"), true)
  assert.equal((saved.calls[0][2] as { notes: string }).notes, "margin")

  // Emptied: the note is removed.
  const emptied = fake({})
  await writeRecordNote(emptied.client, "assignment", "a", "  ")
  assert.deepEqual(emptied.calls.map((c) => c.slice(0, 2)), [["project_assignment_private", "delete"], ["project_assignment_private", "eq"]])

  // Before 131: the old column. A refusal is not taken for a missing table.
  const old = fake({ payment_milestone_private: MISSING })
  await writeRecordNote(old.client, "payment", "a", "n")
  assert.deepEqual(old.calls.find((c) => c[1] === "update"), ["payment_milestones", "update", { notes: "n" }])
  const refused = fake({ payment_milestone_private: { error: { code: "42501", message: "no" } } })
  assert.equal((await writeRecordNote(refused.client, "payment", "a", "n")).error?.code, "42501")
  assert.equal(refused.calls.some((c) => c[1] === "update"), false)

  assert.deepEqual(withoutNotes({ id: "a", notes: "secret" }), { id: "a" })
  console.log("record-notes: all passed")
}
void main()
