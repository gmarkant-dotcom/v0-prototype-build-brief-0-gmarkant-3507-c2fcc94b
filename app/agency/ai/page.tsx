import { redirect } from "next/navigation"

/** AI tools live inside the workflow steps (lib/agency-workflow-steps.ts), not on a page of their own. */
export default function AgencyAIRedirectPage() {
  redirect("/agency")
}
