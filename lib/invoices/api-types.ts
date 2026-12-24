import type { InvoiceReading, InvoiceStatus, InvoiceWarning } from "./invoices"

/** GET /api/partner/invoices. Only the vendor's own side: no budget, category, line, reading or warning. */
export type VendorInvoice = {
  id: string
  projectId: string
  projectName: string
  agencyName: string
  partnershipId: string
  amountCents: number
  invoiceNumber: string
  invoiceDate: string
  note: string | null
  fileName: string
  milestoneId: string | null
  milestoneTitle: string | null
  status: InvoiceStatus
  submittedAt: string
  decidedAt: string | null
  returnReason: string | null
  withdrawnAt: string | null
  /** The number of the returned invoice this one corrects. */
  correctsNumber: string | null
  /** A corrected invoice was already sent for this one. */
  corrected: boolean
}

export type InvoiceableProject = {
  projectId: string
  partnershipId: string
  projectName: string
  agencyName: string
  milestones: Array<{ id: string; title: string; amountCents: number; currency: string; status: string; dueDate: string | null }>
}

/** enabled is false until migration 129 is applied. */
export type VendorInvoices = { enabled: boolean; projects: InvoiceableProject[]; invoices: VendorInvoice[] }

/** GET /api/agency/budget/projects/[projectId]/invoices. */
export type AgencyInvoice = {
  id: string
  documentId: string
  vendorName: string
  amountCents: number
  invoiceNumber: string
  invoiceDate: string
  note: string | null
  fileName: string
  milestoneTitle: string | null
  status: InvoiceStatus
  submittedAt: string
  decidedAt: string | null
  returnReason: string | null
  withdrawnAt: string | null
  correctsNumber: string | null
  categoryId: string | null
  /** Accepted, and its ledger entry was voided afterwards. */
  removedFromBudget: boolean
  warnings: InvoiceWarning[]
  reading: { state: "reading" | "read" | "failed"; errorCode: string | null; values: InvoiceReading | null } | null
}

export type AgencyInvoices = { enabled: boolean; invoices: AgencyInvoice[]; waitingCount: number; waitingCents: number }
