import { PartnerLayout } from "@/components/partner-layout"
import { VendorInvoicesPanel } from "@/components/invoices/vendor-invoices-panel"
import { PaymentSchedule } from "@/components/payments/payment-schedule"

const card = "bg-vendor-surface rounded-xl border border-vendor-border p-5"

/** What the menu's "Invoices & Payments" opens: every project's invoices, then every project's payments. */
export default function PartnerPaymentsPage() {
  return (
    <PartnerLayout>
      <div className="space-y-6">
        <div>
          <h1 className="font-display font-bold text-3xl text-vendor-foreground">Invoices &amp; Payments</h1>
          <p className="text-vendor-muted-strong mt-1">Send an invoice for work you were awarded, see what the agency answered, and confirm the payments you received. Ligament does not move money.</p>
        </div>
        <VendorInvoicesPanel always className={card} />
        <PaymentSchedule className={card} />
      </div>
    </PartnerLayout>
  )
}
