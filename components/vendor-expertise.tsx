"use client"

/**
 * Vendor expertise UI (migration 125, owner request 2026-11-06): the pool filter's data hook, the
 * tag chips and edit button on a pool card, the type-to-create picker used by Add vendor and Edit
 * expertise, the vendor profile's section, and the admin-only rename, merge and delete dialog.
 *
 * Agency portal only. Nothing in this file is rendered on a vendor page, and the tables refuse a
 * vendor session anyway (R1). Before 125 is applied `available` is false and every component here
 * renders nothing.
 */
import { useEffect, useMemo, useState } from "react"
import useSWR from "swr"
import { X, Plus, Pencil, GitMerge, Trash2 } from "lucide-react"
import { GlassCard } from "@/components/glass-card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { cn } from "@/lib/utils"
import {
  EXPERTISE_LABEL_MAX,
  normalizeExpertiseLabel,
  searchExpertiseTags,
  validateNewExpertiseLabel,
  type ExpertiseTag,
} from "@/lib/vendor-expertise"
import {
  VENDOR_EXPERTISE_UNAVAILABLE,
  deleteExpertiseTag,
  findLedPartnershipId,
  loadVendorExpertise,
  mergeExpertiseTags,
  renameExpertiseTag,
  saveVendorExpertise,
  type ExpertiseSelection,
  type VendorExpertiseState,
} from "@/lib/vendor-expertise-client"

async function browserClient() {
  const { createClient } = await import("@/lib/supabase/client")
  return createClient()
}

/**
 * One SWR entry for the whole pool: the vocabulary and every assignment.
 *
 * THE KEY NAMES THE USER. Signing out does not reload the page, so the SWR cache outlives the session;
 * under one fixed key the next person to sign in on the same tab would be shown the previous agency's
 * private tags. Changing organization needs no key of its own: the switcher does a full page load.
 */
export function useVendorExpertise(enabled: boolean) {
  const [userId, setUserId] = useState<string | null>(null)
  useEffect(() => {
    if (!enabled) return
    let cancelled = false
    void (async () => {
      try {
        const { data } = await (await browserClient()).auth.getUser()
        if (!cancelled) setUserId(data.user?.id ?? null)
      } catch {
        // No user, no expertise: the page renders without it.
      }
    })()
    return () => {
      cancelled = true
    }
  }, [enabled])
  const { data, isLoading, mutate } = useSWR<VendorExpertiseState>(
    enabled && userId ? ["vendor-expertise", userId] : null,
    async () => loadVendorExpertise(await browserClient()),
    { revalidateOnFocus: false, keepPreviousData: false }
  )
  return { expertise: data ?? VENDOR_EXPERTISE_UNAVAILABLE, isLoading, reload: mutate }
}

export function ExpertiseChips({ tagIds, tags, className }: { tagIds: string[] | undefined; tags: ExpertiseTag[]; className?: string }) {
  const shown = useMemo(() => {
    if (!tagIds?.length) return []
    const byId = new Map(tags.map((t) => [t.id, t]))
    const seen = new Set<string>()
    const out: ExpertiseTag[] = []
    for (const id of tagIds) {
      const t = byId.get(id)
      if (t && !seen.has(id)) {
        seen.add(id)
        out.push(t)
      }
    }
    return out.sort((a, b) => a.label.localeCompare(b.label, undefined, { sensitivity: "base" }))
  }, [tagIds, tags])
  if (shown.length === 0) return null
  return (
    <div className={cn("flex flex-wrap gap-1", className)}>
      {shown.map((t) => (
        <span key={t.id} className="font-mono text-2xs px-1.5 py-0.5 rounded border border-accent/30 bg-accent/5 text-accent">
          {t.label}
        </span>
      ))}
    </div>
  )
}

/** Opens the edit dialog for one vendor: "Add expertise" with no tags, "Edit expertise" with some. */
export function ExpertiseEditButton({ tagged, vendorName, onClick }: { tagged: boolean; vendorName: string; onClick: () => void }) {
  const label = tagged ? "Edit expertise" : "Add expertise"
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex items-center gap-1 whitespace-nowrap font-mono text-2xs text-accent px-2 py-1 rounded-md border border-accent hover:bg-accent/10 transition-colors"
      aria-label={`${label} for ${vendorName}`}
    >
      {tagged ? <Pencil className="w-3 h-3" /> : <Plus className="w-3 h-3" />}
      {label}
    </button>
  )
}

/**
 * Type-to-create. Existing tags are offered as you type; Enter or "Add" on a new term queues it to
 * be created when the vendor is saved. An exact duplicate (after normalizing case, spacing and
 * punctuation) is never created: the existing tag is selected instead. Close matches are shown
 * under the input as "Did you mean".
 */
export function ExpertisePicker({
  tags,
  value,
  onChange,
  disabled,
}: {
  tags: ExpertiseTag[]
  value: ExpertiseSelection
  onChange: (next: ExpertiseSelection) => void
  disabled?: boolean
}) {
  const [query, setQuery] = useState("")
  const [open, setOpen] = useState(false)

  // Queued new labels count as vocabulary for duplicate checks, so the same term cannot be queued twice.
  const pending: ExpertiseTag[] = useMemo(
    () => value.newLabels.map((label) => ({ id: `new:${normalizeExpertiseLabel(label)}`, label, normalizedLabel: normalizeExpertiseLabel(label) })),
    [value.newLabels]
  )
  const vocabulary = useMemo(() => [...tags, ...pending], [tags, pending])
  const selectedIds = useMemo(() => new Set([...value.tagIds, ...pending.map((p) => p.id)]), [value.tagIds, pending])

  const options = useMemo(
    () => searchExpertiseTags(query, tags).filter((t) => !selectedIds.has(t.id)),
    [query, tags, selectedIds]
  )
  const check = query.trim() ? validateNewExpertiseLabel(query, vocabulary) : null

  const selectExisting = (id: string) => {
    if (id.startsWith("new:")) return
    if (!value.tagIds.includes(id)) onChange({ ...value, tagIds: [...value.tagIds, id] })
    setQuery("")
  }
  const queueNew = () => {
    if (!check) return
    if (!check.ok) {
      if (check.reason === "duplicate") selectExisting(check.existing.id)
      return
    }
    onChange({ ...value, newLabels: [...value.newLabels, check.label] })
    setQuery("")
  }
  const remove = (id: string) => {
    if (id.startsWith("new:")) {
      const key = id.slice(4)
      onChange({ ...value, newLabels: value.newLabels.filter((l) => normalizeExpertiseLabel(l) !== key) })
    } else {
      onChange({ ...value, tagIds: value.tagIds.filter((t) => t !== id) })
    }
  }

  const selectedTags = [
    ...value.tagIds.map((id) => tags.find((t) => t.id === id)).filter((t): t is ExpertiseTag => Boolean(t)),
    ...pending,
  ]

  return (
    <div>
      {selectedTags.length > 0 && (
        <div className="flex flex-wrap gap-1.5 mb-2">
          {selectedTags.map((t) => (
            <span
              key={t.id}
              className="inline-flex items-center gap-1 font-mono text-2xs px-2 py-1 rounded border border-accent/40 bg-accent/10 text-accent"
            >
              {t.label}
              {t.id.startsWith("new:") && <span className="text-foreground-muted">(new)</span>}
              <button
                type="button"
                onClick={() => remove(t.id)}
                disabled={disabled}
                className="hover:text-foreground"
                aria-label={`Remove ${t.label}`}
              >
                <X className="w-3 h-3" />
              </button>
            </span>
          ))}
        </div>
      )}
      <div className="relative">
        <div className="flex gap-2">
          <Input
            value={query}
            disabled={disabled}
            maxLength={EXPERTISE_LABEL_MAX + 10}
            onChange={(e) => {
              setQuery(e.target.value)
              setOpen(true)
            }}
            onFocus={() => setOpen(true)}
            onBlur={() => setTimeout(() => setOpen(false), 150)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault()
                if (check && !check.ok && check.reason === "duplicate") selectExisting(check.existing.id)
                else if (check?.ok) queueNew()
                else if (options[0]) selectExisting(options[0].id)
              } else if (e.key === "Escape") {
                setOpen(false)
              }
            }}
            placeholder={tags.length > 0 ? "Type to find or add expertise, e.g. theatrical lighting" : "Type an expertise, e.g. theatrical lighting"}
            className="bg-white/5 border-border text-foreground placeholder:text-foreground-muted/50"
          />
          <Button
            type="button"
            variant="outline"
            disabled={disabled || !check || (!check.ok && check.reason !== "duplicate")}
            onClick={queueNew}
            className="border-border text-foreground hover:bg-white/5 shrink-0"
          >
            <Plus className="w-4 h-4 mr-1" /> Add
          </Button>
        </div>
        {/* Floats over the modal body with no overlay of its own: opaque bg-popover (CLAUDE.md). */}
        {open && options.length > 0 && (
          <div className="absolute z-[60] mt-1 w-full max-h-48 overflow-y-auto rounded-lg border border-border bg-popover shadow-lg">
            {options.map((t) => (
              <button
                key={t.id}
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => selectExisting(t.id)}
                className="block w-full text-left px-3 py-2 text-sm text-foreground hover:bg-white/10"
              >
                {t.label}
              </button>
            ))}
          </div>
        )}
      </div>
      {check && !check.ok && check.reason === "duplicate" && (
        <p className="mt-2 text-xs text-foreground-muted">
          {check.existing.id.startsWith("new:") || selectedIds.has(check.existing.id)
            ? <>&ldquo;{check.existing.label}&rdquo; is already added above.</>
            : <>&ldquo;{check.existing.label}&rdquo; is already in your list. Press Enter to use it.</>}
        </p>
      )}
      {check && !check.ok && check.reason === "too_long" && (
        <p className="mt-2 text-xs text-red-400">Keep expertise to {EXPERTISE_LABEL_MAX} characters or fewer.</p>
      )}
      {check && !check.ok && check.reason === "empty" && query.trim() !== "" && (
        <p className="mt-2 text-xs text-red-400">Expertise needs at least one letter or number.</p>
      )}
      {check?.ok && check.nearMatches.length > 0 && (
        <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs text-foreground-muted">
          <span>Did you mean</span>
          {check.nearMatches.map((m) =>
            m.tag.id.startsWith("new:") ? (
              <span key={m.tag.id} className="font-mono text-2xs px-2 py-0.5 rounded border border-border">
                {m.tag.label} (queued)
              </span>
            ) : (
              <button
                key={m.tag.id}
                type="button"
                onClick={() => selectExisting(m.tag.id)}
                className="font-mono text-2xs px-2 py-0.5 rounded border border-accent/40 text-accent hover:bg-accent/10"
              >
                {m.tag.label}
              </button>
            )
          )}
          <span>? Or press Add to create &ldquo;{check.label}&rdquo;.</span>
        </div>
      )}
    </div>
  )
}

/** Edit the expertise on one existing pool row (any status). */
export function ExpertiseEditDialog({
  target,
  expertise,
  onClose,
  onSaved,
}: {
  target: { partnershipId: string; vendorName: string } | null
  expertise: VendorExpertiseState
  onClose: () => void
  onSaved: () => void
}) {
  return (
    <Dialog open={!!target} onOpenChange={(o) => { if (!o) onClose() }}>
      <DialogContent className="bg-card border-border text-foreground">
        {target && (
          <ExpertiseEditBody key={target.partnershipId} target={target} expertise={expertise} onClose={onClose} onSaved={onSaved} />
        )}
      </DialogContent>
    </Dialog>
  )
}

function ExpertiseEditBody({
  target,
  expertise,
  onClose,
  onSaved,
}: {
  target: { partnershipId: string; vendorName: string }
  expertise: VendorExpertiseState
  onClose: () => void
  onSaved: () => void
}) {
  const current = expertise.byPartnership[target.partnershipId] ?? []
  const [value, setValue] = useState<ExpertiseSelection>({ tagIds: current, newLabels: [] })
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const save = async () => {
    if (!expertise.orgId) return
    setSaving(true)
    setError(null)
    const res = await saveVendorExpertise(await browserClient(), expertise.orgId, target.partnershipId, value, current)
    setSaving(false)
    if ("error" in res) {
      setError(res.error)
      return
    }
    onSaved()
    onClose()
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle className="font-display">Expertise</DialogTitle>
        <DialogDescription className="text-foreground-muted">
          What {target.vendorName} is good at, in your team&apos;s words. Only your organization sees these.
        </DialogDescription>
      </DialogHeader>
      <ExpertisePicker tags={expertise.tags} value={value} onChange={setValue} disabled={saving} />
      {error && <p className="text-xs text-red-400">{error}</p>}
      <DialogFooter className="gap-2">
        <Button variant="outline" onClick={onClose} disabled={saving}>
          Cancel
        </Button>
        <Button onClick={save} disabled={saving} className="bg-accent text-accent-foreground hover:bg-accent/90">
          {saving ? "Saving..." : "Save expertise"}
        </Button>
      </DialogFooter>
    </>
  )
}

/**
 * The Expertise section of the agency's vendor profile page. Reads and reloads the same SWR entry as
 * the pool, so a change on either page shows on the other. Renders nothing before 125 is applied, or
 * when the acting organization has no pool row with this vendor.
 */
export function VendorProfileExpertise({ vendorOrgId, vendorName }: { vendorOrgId: string; vendorName: string }) {
  const { expertise, reload } = useVendorExpertise(true)
  const [editing, setEditing] = useState(false)
  const orgId = expertise.available ? expertise.orgId : null
  // keepPreviousData is on app-wide; here it would put one vendor's row id under another vendor's name.
  const { data: partnershipId } = useSWR<string | null>(
    orgId ? ["vendor-expertise-partnership", orgId, vendorOrgId] : null,
    async () => findLedPartnershipId(await browserClient(), orgId as string, vendorOrgId),
    { keepPreviousData: false }
  )
  if (!orgId || !partnershipId) return null
  const tagIds = expertise.byPartnership[partnershipId]
  const tagged = (tagIds?.length ?? 0) > 0
  return (
    <GlassCard className="p-6">
      <h2 className="font-display font-bold text-lg text-foreground mb-1">Expertise</h2>
      <p className="text-xs text-foreground-muted mb-4">
        Private to your agency - not visible to the vendor
      </p>
      {tagged ? (
        <ExpertiseChips tagIds={tagIds} tags={expertise.tags} className="mb-3" />
      ) : (
        <p className="text-sm text-foreground-muted mb-3">No expertise added yet.</p>
      )}
      <ExpertiseEditButton tagged={tagged} vendorName={vendorName} onClick={() => setEditing(true)} />
      <ExpertiseEditDialog
        target={editing ? { partnershipId, vendorName } : null}
        expertise={expertise}
        onClose={() => setEditing(false)}
        onSaved={() => void reload()}
      />
    </GlassCard>
  )
}

/** Organization owners and admins: rename a tag, merge one into another, or delete an unused one (R3). */
export function ExpertiseManageDialog({
  open,
  expertise,
  onClose,
  onChanged,
}: {
  open: boolean
  expertise: VendorExpertiseState
  onClose: () => void
  onChanged: () => void
}) {
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const [renameText, setRenameText] = useState("")
  const [mergeSourceId, setMergeSourceId] = useState<string | null>(null)
  const [mergeTargetId, setMergeTargetId] = useState("")
  const [deletingId, setDeletingId] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const counts = useMemo(() => {
    const out: Record<string, number> = {}
    for (const ids of Object.values(expertise.byPartnership)) for (const id of ids) out[id] = (out[id] ?? 0) + 1
    return out
  }, [expertise.byPartnership])

  const renameCheck = renamingId && renameText.trim() ? validateNewExpertiseLabel(renameText, expertise.tags, renamingId) : null

  const reset = () => {
    setRenamingId(null)
    setRenameText("")
    setMergeSourceId(null)
    setMergeTargetId("")
    setDeletingId(null)
    setError(null)
  }

  const doRename = async () => {
    if (!renamingId || !renameCheck?.ok) return
    setBusy(true)
    setError(null)
    const res = await renameExpertiseTag(await browserClient(), renamingId, renameCheck.label)
    setBusy(false)
    if ("error" in res) {
      setError(res.error)
      return
    }
    setNotice(`Renamed to "${renameCheck.label}".`)
    reset()
    onChanged()
  }

  const doMerge = async () => {
    if (!mergeSourceId || !mergeTargetId) return
    const source = expertise.tags.find((t) => t.id === mergeSourceId)
    const target = expertise.tags.find((t) => t.id === mergeTargetId)
    setBusy(true)
    setError(null)
    const res = await mergeExpertiseTags(await browserClient(), mergeSourceId, mergeTargetId)
    setBusy(false)
    if ("error" in res) {
      setError(res.error)
      return
    }
    setNotice(`Merged "${source?.label ?? ""}" into "${target?.label ?? ""}". Every vendor that had it now has "${target?.label ?? ""}".`)
    reset()
    onChanged()
  }

  const doDelete = async () => {
    if (!deletingId) return
    const label = expertise.tags.find((t) => t.id === deletingId)?.label ?? ""
    setBusy(true)
    setError(null)
    const res = await deleteExpertiseTag(await browserClient(), deletingId)
    setBusy(false)
    // Reload either way: a refusal means a colleague tagged a vendor with it, or already deleted it.
    onChanged()
    if ("error" in res) {
      setDeletingId(null)
      setError(res.error)
      return
    }
    setNotice(`Deleted "${label}".`)
    reset()
  }

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o && !busy) { reset(); setNotice(null); onClose() } }}>
      <DialogContent className="bg-card border-border text-foreground max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="font-display">Manage expertise</DialogTitle>
          <DialogDescription className="text-foreground-muted">
            Rename a term, or merge two that mean the same thing. Merging keeps every vendor&apos;s tags. A term can be deleted once no vendor has it, removed contacts included. Only owners and admins see this.
          </DialogDescription>
        </DialogHeader>
        {notice && <p className="text-xs text-accent">{notice}</p>}
        {error && <p className="text-xs text-red-400">{error}</p>}
        <div className="space-y-2">
          {expertise.tags.map((t) => (
            <div key={t.id} className="rounded-lg border border-border bg-white/5 p-3">
              {renamingId === t.id ? (
                <div className="space-y-2">
                  <Input
                    value={renameText}
                    autoFocus
                    onChange={(e) => setRenameText(e.target.value)}
                    onKeyDown={(e) => { if (e.key === "Enter") void doRename() }}
                    className="bg-white/5 border-border text-foreground"
                  />
                  {renameCheck && !renameCheck.ok && renameCheck.reason === "duplicate" && (
                    <p className="text-xs text-foreground-muted">
                      &ldquo;{renameCheck.existing.label}&rdquo; already exists. Merge into it instead.
                    </p>
                  )}
                  {renameCheck && !renameCheck.ok && renameCheck.reason !== "duplicate" && (
                    <p className="text-xs text-red-400">Use a letter or number, {EXPERTISE_LABEL_MAX} characters at most.</p>
                  )}
                  {renameCheck?.ok && renameCheck.nearMatches.length > 0 && (
                    <p className="text-xs text-foreground-muted">
                      Close to {renameCheck.nearMatches.map((m) => `"${m.tag.label}"`).join(", ")}. Consider merging instead.
                    </p>
                  )}
                  <div className="flex gap-2">
                    <Button size="sm" onClick={doRename} disabled={busy || !renameCheck?.ok || renameCheck.label === t.label}
                      className="bg-accent text-accent-foreground hover:bg-accent/90">
                      Save name
                    </Button>
                    <Button size="sm" variant="outline" onClick={reset} disabled={busy}>Cancel</Button>
                  </div>
                </div>
              ) : mergeSourceId === t.id ? (
                <div className="space-y-2">
                  <p className="text-sm">
                    Merge &ldquo;{t.label}&rdquo; into:
                  </p>
                  <select
                    value={mergeTargetId}
                    onChange={(e) => setMergeTargetId(e.target.value)}
                    className="w-full rounded-md border border-border bg-popover text-foreground text-sm px-2 py-2"
                  >
                    <option value="">Choose a term</option>
                    {expertise.tags.filter((o) => o.id !== t.id).map((o) => (
                      <option key={o.id} value={o.id}>{o.label}</option>
                    ))}
                  </select>
                  <p className="text-xs text-foreground-muted">
                    {counts[t.id] ?? 0} vendor{(counts[t.id] ?? 0) === 1 ? "" : "s"} tagged &ldquo;{t.label}&rdquo; will be tagged with the term you choose, and &ldquo;{t.label}&rdquo; will be removed from the list.
                  </p>
                  <div className="flex gap-2">
                    <Button size="sm" onClick={doMerge} disabled={busy || !mergeTargetId}
                      className="bg-accent text-accent-foreground hover:bg-accent/90">
                      {busy ? "Merging..." : "Merge"}
                    </Button>
                    <Button size="sm" variant="outline" onClick={reset} disabled={busy}>Cancel</Button>
                  </div>
                </div>
              ) : deletingId === t.id ? (
                <div className="space-y-2">
                  <p className="text-sm">Delete &ldquo;{t.label}&rdquo; from your list? No vendor has it.</p>
                  <div className="flex gap-2">
                    <Button size="sm" variant="destructive-outline" onClick={doDelete} disabled={busy}>
                      {busy ? "Deleting..." : "Delete"}
                    </Button>
                    <Button size="sm" variant="outline" onClick={reset} disabled={busy}>Cancel</Button>
                  </div>
                </div>
              ) : (
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <span className="text-sm text-foreground">{t.label}</span>
                    <span className="ml-2 font-mono text-2xs text-foreground-muted">
                      {counts[t.id] ?? 0} vendor{(counts[t.id] ?? 0) === 1 ? "" : "s"}
                    </span>
                  </div>
                  <div className="flex gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => { reset(); setNotice(null); setRenamingId(t.id); setRenameText(t.label) }}
                      className="p-1.5 rounded text-foreground-muted hover:text-accent"
                      title="Rename"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                    {expertise.tags.length > 1 && (
                      <button
                        type="button"
                        onClick={() => { reset(); setNotice(null); setMergeSourceId(t.id) }}
                        className="p-1.5 rounded text-foreground-muted hover:text-accent"
                        title="Merge into another term"
                      >
                        <GitMerge className="w-3.5 h-3.5" />
                      </button>
                    )}
                    {!counts[t.id] && (
                      <button
                        type="button"
                        onClick={() => { reset(); setNotice(null); setDeletingId(t.id) }}
                        className="p-1.5 rounded text-foreground-muted hover:text-red-400"
                        title="Delete"
                        aria-label={`Delete ${t.label}`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => { reset(); setNotice(null); onClose() }} disabled={busy}>
            Done
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
