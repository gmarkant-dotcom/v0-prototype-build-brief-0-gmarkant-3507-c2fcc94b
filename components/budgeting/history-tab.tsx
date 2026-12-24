"use client"

import { useState } from "react"
import { Button } from "@/components/ui/button"
import { ActionMessage, BudgetErrorState, BudgetLoading, QuietEmpty } from "./budget-states"
import { budgetFetch, errorMessage, projectBase } from "@/lib/budget/client-api"
import { useMoneyHistory } from "@/lib/budget/hooks"
import type { HistoryItem } from "@/lib/budget/history-view"
import type { MoneyHistoryPage } from "@/lib/server/budget/history"
import { formatDateTime } from "@/lib/utils"

/** Who changed which amount, when, before and after (131). Read only: the database writes it. */
export function HistoryTab({ projectId }: { projectId: string }) {
  const first = useMoneyHistory(projectId)
  const [older, setOlder] = useState<{ after: number; pages: MoneyHistoryPage[] } | null>(null)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState<string | null>(null)

  if (first.isLoading) return <BudgetLoading label="Loading history" />
  if (first.error) return <BudgetErrorState error={first.error} feature="Money history" onRetry={() => first.mutate()} />
  const page = first.data?.history
  if (!page) return null
  if (page.items.length === 0) return <QuietEmpty>No changes yet. Each new or changed amount on this project is listed here.</QuietEmpty>

  // Older pages belong to the first page they were loaded under. When that moves on, they are loaded again.
  const pages = older && older.after === page.nextBefore ? older.pages : []
  const items: HistoryItem[] = [...page.items, ...pages.flatMap((p) => p.items)]
  const next = pages.length > 0 ? pages[pages.length - 1].nextBefore : page.nextBefore

  async function loadOlder(before: number, anchor: number) {
    setBusy(true)
    setFailed(null)
    try {
      const { history } = await budgetFetch<{ history: MoneyHistoryPage }>(`${projectBase(projectId)}/history?before=${before}`)
      setOlder({ after: anchor, pages: [...pages, history] })
    } catch (e) {
      setFailed(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-4">
      <p className="text-sm text-foreground-muted">
        Every change to an amount on this project, newest first. Only your agency sees this, and nobody can change or remove it.
      </p>
      <ul className="divide-y divide-border rounded-lg border border-border">
        {items.map((item) => (
          <li key={item.id} className="px-4 py-3">
            <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
              <span className="text-sm font-bold text-foreground break-words">{item.what}</span>
              <span className="font-mono text-2xs text-foreground-muted">
                {item.who}, {formatDateTime(item.at)}
              </span>
            </div>
            {item.changes.length > 0 ? (
              <ul className="mt-1 space-y-0.5 text-sm text-foreground-muted">
                {item.changes.map((c) => (
                  <li key={c.label} className="break-words">
                    {c.label}: {c.from !== null ? <span>{c.from}</span> : null}
                    {c.from !== null && c.to !== null ? " to " : null}
                    {c.to !== null ? <span className="text-foreground">{c.to}</span> : null}
                    {c.to === null && !item.removed ? " (now empty)" : null}
                  </li>
                ))}
              </ul>
            ) : null}
          </li>
        ))}
      </ul>
      {next !== null && page.nextBefore !== null ? (
        <Button variant="outline" size="sm" className="border-border font-mono" disabled={busy} onClick={() => void loadOlder(next, page.nextBefore as number)}>
          {busy ? "Loading..." : "Show older changes"}
        </Button>
      ) : null}
      <ActionMessage message={failed ? { tone: "error", text: failed } : null} />
    </div>
  )
}
