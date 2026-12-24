"use client"

import { useCallback, useEffect, useState } from "react"
import { AdminHeader } from "@/components/admin-header"
import { Button } from "@/components/ui/button"
import { CONTACT_TOPICS } from "@/lib/contact-outcome"
import { sayError } from "@/lib/say-error"
import { formatDateTime } from "@/lib/utils"

// Mirrors what app/api/admin/messages/route.ts sends.
type Message = {
  id: string
  created_at: string
  name: string
  email: string
  phone: string | null
  title: string
  company_type: string
  company_size: string
  interested_product: string
  company_name?: string | null
  message?: string | null
  handled_at?: string | null
  handled_by_name?: string | null
}

const given = (text: string | null | undefined) => (text && text !== "Not provided" ? text : null)

export default function AdminMessagesPage() {
  const [messages, setMessages] = useState<Message[] | null>(null)
  const [more, setMore] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [canMark, setCanMark] = useState(false)
  const [marking, setMarking] = useState<string | null>(null)
  const [markError, setMarkError] = useState<{ id: string; text: string } | null>(null)

  const mark = async (id: string, handled: boolean) => {
    setMarking(id)
    setMarkError(null)
    try {
      const res = await fetch("/api/admin/messages", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, handled }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || "")
      setMessages((seen) => (seen ?? []).map((m) => (m.id === id ? { ...m, handled_at: data.handled_at, handled_by_name: data.handled_by_name } : m)))
    } catch (e) {
      setMarkError({ id, text: sayError(e, "The mark was not saved") })
    } finally {
      setMarking(null)
    }
  }

  const load = useCallback(async (before?: string) => {
    setLoading(true)
    setError(null)
    try {
      const res = await fetch(`/api/admin/messages${before ? `?before=${encodeURIComponent(before)}` : ""}`, { cache: "no-store" })
      const data = await res.json().catch(() => ({}))
      if (!res.ok || !Array.isArray(data.messages)) throw new Error(data.error || "")
      setMessages((seen) => (before ? [...(seen ?? []), ...data.messages] : data.messages))
      setMore(data.more === true)
      setCanMark(data.can_mark === true)
    } catch (e) {
      setError(sayError(e, "Failed to load the messages"))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  return (
    <div className="min-h-screen bg-[#0C3535]">
      <AdminHeader current="/admin/messages" />
      <main className="max-w-4xl mx-auto px-6 py-8">
        <h1 className="font-display font-bold text-3xl text-white mb-2">Messages</h1>
        <p className="text-white/70 mb-2">What people wrote through the contact form and the help entry, newest first.</p>
        <p className="text-white/70 text-sm mb-8">
          Each one is also emailed to hello@withligament.com. This page cannot tell you whether that email arrived.{" "}
          {canMark
            ? "Mark a message as handled when you have answered it, so nobody answers twice."
            : "It cannot tell you whether somebody has already answered either. Look for it in the mailbox before you reply."}
        </p>

        {error && (
          <div role="alert" className="mb-6 flex items-start gap-3 rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-100">
            <span className="flex-1">{error}</span>
            <button type="button" onClick={() => void load()} className="underline">
              Try again
            </button>
          </div>
        )}
        {messages?.length === 0 && <p className="text-white/70 text-sm">Nobody has written yet.</p>}
        <ul className="space-y-4">
          {(messages ?? []).map((m) => (
            <li key={m.id} className="bg-white/5 border border-white/10 rounded-xl p-4">
              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-white font-medium break-words">{[m.name, m.company_name].filter(Boolean).join(", ")}</div>
                  <div className="text-sm text-white/70 break-words">{[m.email, m.phone].filter(Boolean).join(", ")}</div>
                </div>
                <Button asChild size="sm" variant="outline" className="border-white/20 text-white hover:bg-white/10 bg-transparent shrink-0 self-start">
                  <a href={`mailto:${encodeURIComponent(m.email).replace("%40", "@")}?subject=${encodeURIComponent("Your message to Ligament")}`}>Reply by email</a>
                </Button>
              </div>
              <p className="mt-3 text-white whitespace-pre-wrap break-words">{m.message || <span className="text-white/60">No message was written.</span>}</p>
              <p className="mt-3 text-xs text-white/60">
                {[
                  formatDateTime(m.created_at),
                  CONTACT_TOPICS[m.interested_product] ?? m.interested_product,
                  given(m.title),
                  given(m.company_type) !== given(m.title) ? given(m.company_type) : null,
                  given(m.company_size) ? `${m.company_size} people` : null,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
              {canMark && (
                <div className="mt-3 flex flex-wrap items-center gap-3 border-t border-white/10 pt-3 text-sm">
                  {m.handled_at && (
                    <span className="text-white/80">
                      Handled{m.handled_by_name ? ` by ${m.handled_by_name}` : ""} on {formatDateTime(m.handled_at)}
                    </span>
                  )}
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={marking === m.id}
                    className="border-white/20 text-white hover:bg-white/10 bg-transparent"
                    onClick={() => void mark(m.id, !m.handled_at)}
                  >
                    {m.handled_at ? "Mark as not handled" : "Mark as handled"}
                  </Button>
                  {markError?.id === m.id && (
                    <span role="alert" className="text-red-200">
                      {markError.text}
                    </span>
                  )}
                </div>
              )}
            </li>
          ))}
        </ul>
        {loading && (
          <p role="status" className="mt-6 text-white/60 text-sm">
            Loading...
          </p>
        )}
        {more && !loading && (
          <Button variant="outline" className="mt-6 border-white/20 text-white hover:bg-white/10 bg-transparent" onClick={() => void load(messages?.at(-1)?.created_at)}>
            Show older messages
          </Button>
        )}
      </main>
    </div>
  )
}
