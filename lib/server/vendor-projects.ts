import type { SupabaseClient } from "@supabase/supabase-js"
import type { OrgId } from "@/lib/entitlements"

/**
 * THE VENDOR'S READ OF projects (migration 126, code first). Every vendor-side read of a project goes
 * through here. Do not read `projects` directly on a vendor path.
 *
 * Until 126, "projects_partner_select_assigned" (079) let a vendor read the WHOLE project row,
 * budget_range included, from any assignment in any status. 126 drops that policy and adds
 * public.vendor_awarded_projects(p_project_ids), a SECURITY DEFINER function that returns only the
 * fields below and only for work awarded to the caller's organization:
 *
 *   - the assignment is 'awarded', or 'completed' with an awarded_at;
 *   - the project belongs to the partnership's lead organization;
 *   - partnerships.status is NOT read: ending a relationship cuts future work only (owner ruling).
 *
 * budget_range, description, client_id and created_at are never returned. client_name is, because the
 * owner ruled that an awarded vendor may see it; before an award the only client name a vendor sees is
 * partner_rfp_inbox.client_name_released.
 *
 * Before 126 the function is missing (PGRST202 / 42883) and this applies the same rule in code, with
 * the same fields, so what a vendor sees is identical on either side of the migration.
 */

export type VendorProject = {
  id: string
  org_id: string
  name: string | null
  client_name: string | null
  status: string | null
  start_date: string | null
  end_date: string | null
  updated_at: string | null
}

export type VendorProjectsResult = {
  data: VendorProject[]
  error: { code?: string; message: string } | null
  via: "rpc" | "fallback"
}

/** The vendor-safe columns. 126's function builds exactly these keys. */
export const VENDOR_PROJECT_COLUMNS = "id, org_id, name, client_name, status, start_date, end_date, updated_at"

type AwardRow = {
  project_id: string | null
  status: string | null
  awarded_at: string | null
  partnerships: { lead_org_id?: string | null } | { lead_org_id?: string | null }[] | null
}

/** Awarded, or completed after an award. Mirrors 126's WHERE clause. */
export function isAwardedAssignment(row: { status?: string | null; awarded_at?: string | null }): boolean {
  return row.status === "awarded" || (row.status === "completed" && Boolean(row.awarded_at))
}

/** Allow-list a row from either source. Unknown keys never pass. */
function toVendorProject(row: Record<string, unknown>): VendorProject {
  const s = (k: string) => (typeof row[k] === "string" ? (row[k] as string) : null)
  return {
    id: String(row.id),
    org_id: String(row.org_id),
    name: s("name"),
    client_name: s("client_name"),
    status: s("status"),
    start_date: s("start_date"),
    end_date: s("end_date"),
    updated_at: s("updated_at"),
  }
}

/**
 * May the caller open a document shared with all vendors? Only when the caller's organization was
 * awarded work on THAT document's own project: the rule migration 127 put in the database, asked again
 * by the route. Any other visibility answers false and is decided elsewhere. An error is not a refusal,
 * so it is returned for the caller to report.
 */
export async function mayOpenSharedDocument(
  client: SupabaseClient,
  callerOrgIds: readonly OrgId[],
  document: { project_id?: unknown; visibility?: unknown }
): Promise<{ allowed: boolean; error: VendorProjectsResult["error"] }> {
  const projectId = document.project_id
  if (document.visibility !== "all_partners" || typeof projectId !== "string" || !projectId) return { allowed: false, error: null }
  const { data, error } = await readVendorProjects(client, callerOrgIds, [projectId])
  if (error) return { allowed: false, error }
  return { allowed: data.some((p) => p.id === projectId), error: null }
}

function isMissingFunction(error: { code?: string } | null): boolean {
  return Boolean(error && (error.code === "PGRST202" || error.code === "42883"))
}

/**
 * Projects awarded to the caller, vendor-safe fields only, with the CALLER'S SESSION client.
 *   callerOrgIds: the caller's own organizations, from resolveCallerOrgIds().
 *   projectIds:   restrict to these projects; omit for all of them.
 */
export async function readVendorProjects(
  client: SupabaseClient,
  callerOrgIds: readonly OrgId[],
  projectIds?: readonly string[]
): Promise<VendorProjectsResult> {
  const ids = projectIds ? Array.from(new Set(projectIds.filter(Boolean))) : null
  if (callerOrgIds.length === 0 || (ids && ids.length === 0)) return { data: [], error: null, via: "rpc" }

  const rpc = await client.rpc("vendor_awarded_projects", { p_project_ids: ids })
  if (!rpc.error) {
    const rows = Array.isArray(rpc.data) ? (rpc.data as unknown[]) : []
    return {
      data: rows.filter((r): r is Record<string, unknown> => !!r && typeof r === "object").map(toVendorProject),
      error: null,
      via: "rpc",
    }
  }
  if (!isMissingFunction(rpc.error)) return { data: [], error: rpc.error, via: "rpc" }

  // 126 not applied: the old policy still admits the row, so prove the award here and name the columns.
  let awards = client
    .from("project_assignments")
    .select("project_id, status, awarded_at, partnerships!inner(lead_org_id, vendor_org_id)")
    .in("partnerships.vendor_org_id", [...callerOrgIds])
    .in("status", ["awarded", "completed"])
  if (ids) awards = awards.in("project_id", ids)
  const { data: awardRows, error: awardErr } = await awards
  if (awardErr) return { data: [], error: awardErr, via: "fallback" }

  const leadsByProject = new Map<string, Set<string>>()
  for (const row of (awardRows || []) as unknown as AwardRow[]) {
    if (!row.project_id || !isAwardedAssignment(row)) continue
    const partnership = Array.isArray(row.partnerships) ? row.partnerships[0] : row.partnerships
    if (!partnership?.lead_org_id) continue
    const leads = leadsByProject.get(row.project_id) ?? new Set<string>()
    leads.add(partnership.lead_org_id)
    leadsByProject.set(row.project_id, leads)
  }
  if (leadsByProject.size === 0) return { data: [], error: null, via: "fallback" }

  const { data, error } = await client
    .from("projects")
    .select(VENDOR_PROJECT_COLUMNS)
    .in("id", Array.from(leadsByProject.keys()))
  if (error) return { data: [], error, via: "fallback" }
  return {
    data: ((data || []) as unknown as Record<string, unknown>[])
      .map(toVendorProject)
      .filter((p) => leadsByProject.get(p.id)?.has(p.org_id)),
    error: null,
    via: "fallback",
  }
}
