import type { createClient } from "@/lib/supabase/server"
import { orgIdFromColumn } from "@/lib/entitlements"
import { buildBrandedEmailHtml, buildBrandedEmailText, resolveOrgNotificationRecipients, sendToOrgRecipients, siteBaseUrl } from "@/lib/email"
import { recordMilestone } from "@/lib/milestone-events"
import { createOrgNotification, type NotificationType } from "@/lib/notifications"
import { agencyInvoicePath, formatInvoiceAmount, oneLine, vendorInvoicePath } from "@/lib/invoices/invoices"
import type { InvoiceContext } from "@/lib/server/invoices/store"

/**
 * WHO IS TOLD ABOUT AN INVOICE (rule 10). The agency when one is sent, the vendor when it is accepted or
 * returned. Every member of the other company once, by email unless they turned emails off, and in the app.
 * Never the person who acted, even when they belong to both companies. Nothing here can undo or fail what
 * was done: call it after the database has answered.
 *
 * The activity feed also records a withdrawal. A feed line carries no amount and no number.
 */

type Client = Awaited<ReturnType<typeof createClient>>

export type InvoiceEvent = {
  projectId: string
  projectName: string
  partnershipId: string
  leadOrgId: string
  vendorOrgId: string
  agencyName: string
  vendorName: string
  invoiceNumber: string
  amountCents: number
  actorId: string
}

/** The names an event needs, read on the caller's own session. A name they cannot read gets a plain word. */
export async function invoiceEvent(client: Client, i: InvoiceContext, actorId: string, projectName?: string | null): Promise<InvoiceEvent> {
  const [orgs, project] = await Promise.all([
    client.from("organizations").select("id, name").in("id", [i.leadOrgId, i.vendorOrgId]),
    projectName ? null : client.from("projects").select("name").eq("id", i.projectId).maybeSingle(),
  ])
  const nameOf = (id: string) => ((orgs.data ?? []) as Array<{ id: string; name: string | null }>).find((o) => o.id === id)?.name?.trim()
  return {
    projectId: i.projectId,
    projectName: projectName?.trim() || String(project?.data?.name ?? "").trim() || "your project",
    partnershipId: i.partnershipId,
    leadOrgId: i.leadOrgId,
    vendorOrgId: i.vendorOrgId,
    agencyName: nameOf(i.leadOrgId) || "Your lead agency",
    vendorName: nameOf(i.vendorOrgId) || "A vendor",
    invoiceNumber: i.invoiceNumber,
    amountCents: i.amountCents,
    actorId,
  }
}

async function feed(client: Client, e: InvoiceEvent, eventType: "invoice.submit" | "invoice.withdraw" | "invoice.accept" | "invoice.return") {
  await recordMilestone(client, {
    eventType,
    actorSide: eventType === "invoice.submit" || eventType === "invoice.withdraw" ? "vendor" : "agency",
    orgId: orgIdFromColumn(e.leadOrgId),
    actorId: e.actorId,
    vendorOrgId: orgIdFromColumn(e.vendorOrgId),
    partnershipId: e.partnershipId,
    subjectType: "project",
    subjectId: e.projectId,
  })
}

async function tell(client: Client, e: InvoiceEvent, to: { orgId: string; type: NotificationType; title: string; body: string; cta: string; path: string }) {
  try {
    await createOrgNotification({
      supabase: client,
      // The database lets a session tell only a company it still works with. An invoice outlives that.
      asServer: true,
      excludeUserId: e.actorId,
      orgId: to.orgId,
      type: to.type,
      title: to.title,
      message: to.body.split("\n\n")[0],
      link: to.path,
      data: { projectId: e.projectId },
      site: `invoices:${to.type}`,
    })
  } catch (err) {
    console.error("[invoices] notification failed", { type: to.type, error: err instanceof Error ? err.name : "unknown" })
  }
  try {
    const recipients = await resolveOrgNotificationRecipients(orgIdFromColumn(to.orgId), client, { excludeUserId: e.actorId })
    await sendToOrgRecipients(recipients, (recipientName) => {
      const mail = { title: to.title, recipientName, body: to.body, ctaText: to.cta, ctaUrl: `${siteBaseUrl()}${to.path}` }
      return { subject: to.title, html: buildBrandedEmailHtml(mail), text: buildBrandedEmailText(mail) }
    })
  } catch (err) {
    console.error("[invoices] email failed", { type: to.type, error: err instanceof Error ? err.name : "unknown" })
  }
}

const words = (e: InvoiceEvent) => ({
  number: oneLine(e.invoiceNumber, 60),
  project: oneLine(e.projectName),
  agency: oneLine(e.agencyName),
  vendor: oneLine(e.vendorName),
  amount: formatInvoiceAmount(e.amountCents),
})

export async function invoiceSubmitted(client: Client, e: InvoiceEvent, correctsReturned: boolean): Promise<void> {
  const w = words(e)
  await feed(client, e, "invoice.submit")
  await tell(client, e, {
    orgId: e.leadOrgId,
    type: "invoice_submitted",
    title: `${w.vendor} sent ${correctsReturned ? "a corrected invoice" : "an invoice"} for ${w.project}`,
    body: `${w.vendor} sent invoice ${w.number} for ${w.amount} on ${w.project}.\n\nIt is waiting for review. It counts in the project's budget once someone on your team accepts it.`,
    cta: "Review the invoice",
    path: agencyInvoicePath(e.projectId),
  })
}

export async function invoiceAccepted(client: Client, e: InvoiceEvent): Promise<void> {
  const w = words(e)
  await feed(client, e, "invoice.accept")
  await tell(client, e, {
    orgId: e.vendorOrgId,
    type: "invoice_accepted",
    title: `${w.agency} accepted your invoice for ${w.project}`,
    body: `${w.agency} accepted invoice ${w.number} for ${w.amount} on ${w.project}.\n\nAccepted means the invoice was reviewed and recorded. It does not mean it has been paid.`,
    cta: "View your invoices",
    path: vendorInvoicePath(e.projectId),
  })
}

export async function invoiceReturned(client: Client, e: InvoiceEvent, reason: string): Promise<void> {
  const w = words(e)
  await feed(client, e, "invoice.return")
  await tell(client, e, {
    orgId: e.vendorOrgId,
    type: "invoice_returned",
    title: `${w.agency} returned your invoice for ${w.project}`,
    body: `${w.agency} returned invoice ${w.number} for ${w.amount} on ${w.project}.\n\nReason: ${oneLine(reason, 1000)}\n\nYou can send a corrected invoice from the project.`,
    cta: "Send a corrected invoice",
    path: vendorInvoicePath(e.projectId),
  })
}

export const invoiceWithdrawn = (client: Client, e: InvoiceEvent): Promise<void> => feed(client, e, "invoice.withdraw")
