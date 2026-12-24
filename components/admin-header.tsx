import Link from "next/link"
import { ArrowLeft, Shield } from "lucide-react"
import { LigamentLogo } from "@/components/ligament-logo"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"

const PAGES = [
  { href: "/admin/users", name: "People and companies" },
  { href: "/admin/messages", name: "Messages" },
] as const

/** The top of every administrator page. */
export function AdminHeader({ current }: { current: (typeof PAGES)[number]["href"] }) {
  return (
    <header className="border-b border-white/10 px-6 py-4">
      <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
          <Link href="/" aria-label="Ligament home page">
            <LigamentLogo size="md" variant="primary" />
          </Link>
          <div className="flex items-center gap-2 text-white/60">
            <Shield className="w-4 h-4" aria-hidden="true" />
            <span className="font-mono text-xs uppercase tracking-wider">Administrator</span>
          </div>
          <nav aria-label="Administrator pages" className="flex flex-wrap gap-4">
            {PAGES.map((page) => (
              <Link
                key={page.href}
                href={page.href}
                aria-current={page.href === current ? "page" : undefined}
                className={cn("text-sm py-1", page.href === current ? "text-white border-b border-[#C8F53C]" : "text-white/70 hover:text-white")}
              >
                {page.name}
              </Link>
            ))}
          </nav>
        </div>
        <Button asChild variant="outline" className="border-white/20 text-white hover:bg-white/10 bg-transparent">
          <Link href="/">
            <ArrowLeft className="w-4 h-4 mr-2" aria-hidden="true" />
            Back to site
          </Link>
        </Button>
      </div>
    </header>
  )
}
