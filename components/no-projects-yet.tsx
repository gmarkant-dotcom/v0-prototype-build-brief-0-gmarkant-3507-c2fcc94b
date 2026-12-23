"use client"

import { Plus } from "lucide-react"
import { NewProjectDialog } from "@/components/new-project-dialog"
import { Button } from "@/components/ui/button"

/** What a page about projects shows an agency that has none: why it is empty, and the button that changes that. */
export function NoProjectsYet({ children }: { children?: React.ReactNode }) {
  return (
    <div className="mb-6 rounded-xl border border-accent/30 bg-accent/5 p-4 flex flex-wrap items-center justify-between gap-4">
      <div className="min-w-0">
        <div className="font-display font-bold text-sm text-foreground">You have no projects yet</div>
        <p className="text-sm text-foreground-muted mt-1 max-w-2xl">{children ?? "Everything here belongs to a project, so start with one."}</p>
      </div>
      <NewProjectDialog
        goTo={null}
        trigger={
          <Button className="bg-accent text-accent-foreground hover:bg-accent/90">
            <Plus className="w-4 h-4" aria-hidden="true" />
            Create a project
          </Button>
        }
      />
    </div>
  )
}
