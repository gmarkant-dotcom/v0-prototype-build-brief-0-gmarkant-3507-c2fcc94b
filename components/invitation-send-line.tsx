"use client"

import { useState } from "react"
import { Mail } from "lucide-react"
import { canSendNow, type SendState } from "@/lib/invitation-resend"
import { formatDateTime } from "@/lib/utils"

/**
 * Under a vendor who has been invited and has not answered: when the invitation was last emailed,
 * when it can go out again, and the button that sends it. An email that never went out says so.
 */
export function InvitationSendLine({ state, send }: { state: SendState | undefined; send: () => Promise<{ ok: true } | { ok: false; error: string }> }) {
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)
  if (!state || state.kind === "none") return null

  const failed = state.kind === "not-sent"
  const ready = canSendNow(state)
  const run = async () => {
    setBusy(true)
    setMessage(null)
    const result = await send()
    setBusy(false)
    setMessage(result.ok ? { ok: true, text: "Sent." } : { ok: false, text: result.error })
  }

  return (
    <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
      <Mail className={failed ? "w-3 h-3 text-amber-300" : "w-3 h-3 text-foreground-muted"} aria-hidden="true" />
      <span className={failed ? "text-amber-300" : "text-foreground-muted"}>
        {failed
          ? "The invitation email did not go out."
          : `Invitation last sent ${formatDateTime(state.lastSentAt)}.${ready ? "" : ` You can send it again from ${formatDateTime(state.nextSendAt)}.`}`}
      </span>
      {ready && (
        <button
          type="button"
          disabled={busy}
          onClick={(e) => {
            e.stopPropagation()
            void run()
          }}
          className="min-h-8 px-2 rounded-md border border-accent/30 text-accent hover:bg-accent/10 disabled:opacity-60"
        >
          {busy ? "Sending..." : failed ? "Try again" : "Send again"}
        </button>
      )}
      {message && (
        <span role="status" className={message.ok ? "text-accent" : "text-amber-300"}>
          {message.text}
        </span>
      )}
    </div>
  )
}
