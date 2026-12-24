"use client"

import { useState } from "react"
import { Button } from "@/components/ui/button"
import { createClient } from "@/lib/supabase/client"
import { cn } from "@/lib/utils"

/** Signs this browser out and opens `returnTo` again, where the right account can sign in. */
export function SwitchAccountButton({ returnTo, label, quiet }: { returnTo: string; label: string; quiet?: boolean }) {
  const [state, setState] = useState<"idle" | "working" | "failed">("idle")
  const run = async () => {
    setState("working")
    // This browser only: the other account's other devices stay signed in.
    const { error } = await createClient().auth.signOut({ scope: "local" })
    if (error) return setState("failed")
    window.location.assign(returnTo)
  }
  return (
    <>
      <Button
        type="button"
        variant={quiet ? "outline" : "default"}
        onClick={run}
        disabled={state === "working"}
        className={cn("w-full h-auto min-h-11 whitespace-normal font-mono", quiet ? "border-border/50 text-foreground hover:text-foreground" : "bg-accent text-accent-foreground hover:bg-accent/90")}
      >
        {state === "working" ? "Signing out..." : label}
      </Button>
      {state === "failed" && (
        <p role="alert" className="mt-3 text-sm text-red-400">
          You are still signed in. Please check your connection and try again.
        </p>
      )}
    </>
  )
}
