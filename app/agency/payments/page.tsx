import { redirect } from "next/navigation"

/**
 * This address showed a page that was never built. Payments are set up and recorded on a project's
 * engagement, under Delivery Performance, so old links go there.
 */
export default function AgencyPaymentsPage() {
  redirect("/agency/project")
}
