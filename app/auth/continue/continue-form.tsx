"use client"

import { useState } from "react"
import { Button } from "@/components/ui/button"

/** A plain form, so it works before the page's program has loaded. The second click of two does nothing. */
export function ContinueForm({ action, label }: { action: string; label: string }) {
  const [sent, setSent] = useState(false)
  return (
    <form
      method="post"
      action={action}
      onSubmit={(e) => {
        if (sent) e.preventDefault()
        setSent(true)
      }}
    >
      <Button type="submit" aria-disabled={sent} className="w-full min-h-11 bg-accent text-accent-foreground hover:bg-accent/90 font-mono">
        {sent ? "One moment..." : label}
      </Button>
    </form>
  )
}
