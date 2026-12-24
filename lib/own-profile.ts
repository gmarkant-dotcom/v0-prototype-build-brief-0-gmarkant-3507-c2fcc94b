/**
 * Reading the profile columns that nobody can read from the table any more (migration 131): rates, payment
 * terms, default terms, credentials, notification choices, the administrator flag and demo access.
 *
 *   readOwnProfile        the signed-in person's own row, any column, through my_profile()
 *   readCommercialTerms   a colleague's or an ACTIVE counterpart's rates and terms, through
 *                         profile_commercial_terms(). The database decides who gets a row, not the caller.
 *
 * Both work on a database without 131, where the functions are missing and the table still answers. Nothing here
 * takes a service client: the point is that the person's own session is what the database judges.
 */
import type { SupabaseClient } from "@supabase/supabase-js"

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Client = SupabaseClient<any, any, any>
export type ReadError = { message: string; code?: string }
export type Read<T> = { data: T | null; error: ReadError | null }

/** The function is not on this database. PostgREST says PGRST202; the database itself says 42883. */
export const isMissingFunction = (error: ReadError | null | undefined) => error?.code === "PGRST202" || error?.code === "42883"
const isClosed = (error: ReadError | null | undefined) => error?.code === "42501"

// Which way worked last, so that a page does not ask the wrong one first every time. 131 can arrive while this
// process lives, so a closed table sends the next read back to the function.
let tableAnswers = false
export const forgetWhatWorked = () => {
  tableAnswers = false
}

async function functionElseTable<T>(viaFunction: () => PromiseLike<Read<T>>, viaTable: () => PromiseLike<Read<T>>): Promise<Read<T>> {
  if (tableAnswers) {
    const read = await viaTable()
    if (!isClosed(read.error)) return { data: read.data, error: read.error }
    tableAnswers = false
  }
  const read = await viaFunction()
  if (!isMissingFunction(read.error)) return { data: read.data, error: read.error }
  const old = await viaTable()
  if (!old.error) tableAnswers = true
  return { data: old.data, error: old.error }
}

/** `columns` as in a select. No row is `{ data: null, error: null }`, a failed read always carries its error. */
export function readOwnProfile<T = Record<string, unknown>>(client: Client, userId: string, columns: string): Promise<Read<T>> {
  return functionElseTable<T>(
    () => client.rpc("my_profile").select(columns).maybeSingle() as unknown as PromiseLike<Read<T>>,
    () => client.from("profiles").select(columns).eq("id", userId).maybeSingle() as unknown as PromiseLike<Read<T>>
  )
}

export type CommercialTerms = { rate_info: unknown; payment_terms: string | null; payment_terms_custom: string | null; credentials: unknown }

/** Null data means "not for you", or no such person: the answer does not say which. */
export function readCommercialTerms(client: Client, profileId: string): Promise<Read<CommercialTerms>> {
  return functionElseTable<CommercialTerms>(
    () => client.rpc("profile_commercial_terms", { p_profile_id: profileId }).maybeSingle() as unknown as PromiseLike<Read<CommercialTerms>>,
    () => client.from("profiles").select("rate_info, payment_terms, payment_terms_custom, credentials").eq("id", profileId).maybeSingle() as unknown as PromiseLike<Read<CommercialTerms>>
  )
}
