import type { ReactNode } from "react"
import Link from "next/link"
import { LigamentLogo } from "@/components/ligament-logo"
import { HolographicBlobs } from "@/components/holographic-blobs"

/** The one-card page used around signing in: logo, heading, content, legal links. */
export function AuthCard({ title, icon, children }: { title: string; icon?: ReactNode; children: ReactNode }) {
  return (
    <div className="min-h-screen bg-background flex items-center justify-center relative overflow-hidden py-10">
      <HolographicBlobs />
      <main className="w-full max-w-md mx-4 relative z-10">
        <div className="flex justify-center mb-8">
          <Link href="/" aria-label="Ligament home page">
            <LigamentLogo size="md" variant="primary" />
          </Link>
        </div>
        <div className="bg-white/5 backdrop-blur-xl border border-border/30 rounded-lg p-6 sm:p-8 text-center">
          {icon && <div className="w-16 h-16 rounded-full bg-accent/20 flex items-center justify-center mx-auto mb-6 text-accent">{icon}</div>}
          <h1 className="font-display font-black text-2xl text-foreground mb-3">{title}</h1>
          {children}
        </div>
        <div className="mt-6 flex items-center justify-center gap-3">
          <Link href="/terms" className="text-2xs text-foreground/80 hover:text-foreground transition-colors">
            Terms of Service
          </Link>
          <span className="text-foreground-muted/30" aria-hidden="true">
            |
          </span>
          <Link href="/privacy" className="text-2xs text-foreground/80 hover:text-foreground transition-colors">
            Privacy Policy
          </Link>
        </div>
      </main>
    </div>
  )
}
