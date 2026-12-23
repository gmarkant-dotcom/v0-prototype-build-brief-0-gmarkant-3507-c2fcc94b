"use client"

import { useEffect, useState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { resendMessage } from "@/lib/auth-copy"
import { withJourney, type AuthJourney } from "@/lib/auth-journey"
import { createClient } from "@/lib/supabase/client"

const WAIT_SECONDS = 60
/** When this browser last asked, so that a reload does not start the minute again. */
const LAST_SENT_KEY = "ligament:confirmation-sent"

function secondsLeft(): number {
  try {
    const last = Number(window.localStorage.getItem(LAST_SENT_KEY) || 0)
    return Math.max(0, Math.ceil((last + WAIT_SECONDS * 1000 - Date.now()) / 1000))
  } catch {
    return 0
  }
}

/** Called where a confirmation email has just been sent, so the first "again" waits its minute too. */
export function confirmationWasSent() {
  try {
    window.localStorage.setItem(LAST_SENT_KEY, String(Date.now()))
  } catch {
    // Private windows may refuse. The authentication service still counts the minute.
  }
}

/**
 * Sends the confirmation email again, once a minute at most.
 *
 * IT SAYS THE SAME FOR EVERY ADDRESS. Whether the address is new, confirmed or unknown is never shown,
 * and neither is a refusal that only an existing address can get.
 */
export function ResendConfirmation({ journey, email }: { journey: AuthJourney; email?: string }) {
  const [address, setAddress] = useState(email ?? journey.email)
  const [wait, setWait] = useState(0)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<{ text: string; failed: boolean } | null>(null)
  const known = Boolean(email)

  useEffect(() => {
    setWait(secondsLeft())
    const timer = window.setInterval(() => setWait(secondsLeft()), 1000)
    return () => window.clearInterval(timer)
  }, [])

  const send = async (e: React.FormEvent) => {
    e.preventDefault()
    const to = (email ?? address).trim().toLowerCase()
    if (!to || busy || secondsLeft() > 0) return
    setBusy(true)
    setNote(null)
    let refused: { code?: string | null; message?: string | null; status?: number | null } | null = null
    try {
      const { error } = await createClient().auth.resend({
        type: "signup",
        email: to,
        options: { emailRedirectTo: `${window.location.origin}${withJourney("/auth/callback", journey, { email: to, source: "" })}` },
      })
      refused = error
    } catch (err) {
      refused = { status: 0, message: err instanceof Error ? err.message : "" }
    }
    const problem = resendMessage(refused)
    if (!problem) {
      confirmationWasSent()
      setWait(WAIT_SECONDS)
    }
    setNote(problem ? { text: problem, failed: true } : { text: `If ${to} still needs confirming, a new email is on its way. Look in your spam folder too.`, failed: false })
    setBusy(false)
  }

  return (
    <form onSubmit={send} className="space-y-3">
      {!known && (
        <div className="text-left">
          <label htmlFor="resend-email" className="block font-mono text-2xs text-foreground-muted uppercase tracking-wider mb-2">
            Email address you signed up with
          </label>
          <Input
            id="resend-email"
            type="email"
            autoComplete="email"
            required
            value={address}
            onChange={(e) => setAddress(e.target.value)}
            placeholder="you@company.com"
            className="bg-white/5 border-border/30 text-foreground placeholder:text-foreground-muted/50"
          />
        </div>
      )}
      <Button
        type="submit"
        variant="outline"
        disabled={busy || wait > 0}
        className="w-full min-h-11 whitespace-normal border-border/50 text-foreground hover:text-foreground"
      >
        {busy ? "Sending..." : wait > 0 ? `Send it again in ${wait} seconds` : "Send the email again"}
      </Button>
      {note && (
        <p role={note.failed ? "alert" : "status"} className={`text-xs leading-relaxed break-words ${note.failed ? "text-red-400" : "text-foreground-muted"}`}>
          {note.text}
        </p>
      )}
    </form>
  )
}
