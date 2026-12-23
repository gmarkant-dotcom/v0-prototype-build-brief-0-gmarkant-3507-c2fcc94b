/**
 * "The database does not have that yet." Code that needs a migration ships before the migration is
 * applied, so it has to tell this apart from a refusal or a fault.
 *
 *   42P01, PGRST205   the table         42883, PGRST202   the function
 *   42703, PGRST204   the column
 *
 * The first code of each pair is PostgreSQL's, the second is PostgREST's schema cache.
 */
type DbError = { code?: string | null } | null | undefined

const MISSING_OBJECT = new Set(["42P01", "PGRST205", "42883", "PGRST202"])
const MISSING_COLUMN = new Set(["42703", "PGRST204"])

export function isMissingTableOrFunction(error: DbError): boolean {
  return MISSING_OBJECT.has(error?.code ?? "")
}

export function isMissingColumn(error: DbError): boolean {
  return MISSING_COLUMN.has(error?.code ?? "")
}
