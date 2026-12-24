"use client"

import Link from "next/link"
import { useState } from "react"
import { LigamentLogo } from "@/components/ligament-logo"
import { ChevronDown } from "lucide-react"
import { cn } from "@/lib/utils"

type Tab = "general" | "lead" | "partner" | "terms"

type FAQ = { q: string; a: string }

const generalFAQs: FAQ[] = [
  {
    q: "What is Ligament?",
    a: "Ligament is an AI-powered vendor orchestration platform for independent creative agencies. Lead agencies build a vendor pool, send requests for proposal (RFPs), compare and score bids with AI, and review delivery performance. Vendors get discovered, submit bids, and build a track record, all in one platform.",
  },
  {
    q: "Who is Ligament for?",
    a: "Two types of users. Lead Agencies manage their vendor pool, send RFPs, evaluate bids, run onboarding, and review delivery performance. Vendors receive RFP invitations, submit bids, complete onboarding, and track their engagements and reliability score.",
  },
  {
    q: "Is Ligament free for vendors?",
    a: "Yes. Vendors access Ligament to collaborate with Lead Agency users for free, receiving RFP invitations and submitting bids at no cost. Lead Agency users pay for full platform functionality.",
  },
  {
    q: "How much does Ligament cost for lead agencies?",
    a: "Starter is $150/month or $1,500/year for up to 5 active projects and 50 AI analyses a month. Professional is $400/month or $4,000/year for up to 20 active projects and 250 AI analyses a month. Enterprise is custom pricing with unlimited projects and AI analyses. See the pricing page for the full feature comparison.",
  },
  {
    q: "Do I need to create an account to submit a bid?",
    a: "No. If a lead agency sends you a guest link, you can view the full project brief and submit a complete bid without creating a Ligament account. Your link works until the agency's bid date, and for at least 72 hours. The page shows the exact time. After that, ask the agency to send it again. Creating an account afterward is optional. With one, you can follow your bids and choose to be listed on the marketplace.",
  },
  {
    q: "Is my data secure?",
    a: "Data is stored on Supabase hosted on AWS US-East. AI processing uses the Anthropic API. File storage uses Vercel Blob with private access controls. Access rules in the database decide what each company can see, and all connections use HTTPS.",
  },
]

const leadFAQs: FAQ[] = [
  {
    q: "What is the Vendor Pool?",
    a: "Your Vendor Pool is organized into three columns: Active Vendors you already work with, vendors you have Invited but who have not yet joined, and contacts you have added but not invited yet. Build it by inviting vendors directly, uploading a spreadsheet, or finding vendors on the marketplace.",
  },
  {
    q: "Can I import my vendor contacts?",
    a: "Yes. Upload a spreadsheet (CSV or Excel) of contacts, check the rows, and choose which ones to add to your pool. Nobody is written to until you invite them.",
  },
  {
    q: "How does RFP Broadcast work?",
    a: "Upload or create a client brief and Ligament's AI turns it into a structured full request with scope items. Allocate scope items to vendors in your pool or send them by guest link to any vendor, no account required on their end. Each recipient gets a scoped RFP tailored to their deliverable.",
  },
  {
    q: "What is a guest link?",
    a: "The fastest way to get a bid from any vendor, no Ligament account required. Add a vendor's email and name and send an instant, secure, personalized link. It works until your bid date, for at least 72 hours and at most 90 days. They can view the brief, upload files, and submit a complete bid, then are invited to create a profile afterward to keep tracking it.",
  },
  {
    q: "How does Bid Management work?",
    a: "All bids, from your vendor pool and from guests alike, appear in one pipeline. Generate an AI summary and cost decomposition for any bid, or select several to compare side by side with an AI narrative that surfaces pricing gaps and scope risks. Shortlist, request meetings, leave feedback, award, or decline from the same view.",
  },
  {
    q: "How does AI bid scoring work?",
    a: "Score bids against configurable criteria, seven by default (creative approach, production capability, budget, timeline, business criteria compliance, vendor track record, and risk). AI pre-scores each criterion 1-10 with a written rationale you can accept or override with your own score and notes. The weighted scores roll up into a single 0-100 composite for ranking bids against each other.",
  },
  {
    q: "What is Onboarding?",
    a: "After awarding a bid, send a structured onboarding package with kickoff details, brand guidelines, and key project documents. Vendors mark the package as reviewed in their portal, and you see that on the Onboarding page.",
  },
  {
    q: "How do vendor invoices work?",
    a: "A vendor you awarded work sends its invoice as a file, with the amount, number and date. You find it under Budgeting, in the project's Documents. Accept it and the amount you confirm is added to the project's costs, or return it with a reason. Nothing is added to your budget before you accept. Ligament does not pay the invoice: you pay your vendor as you do today.",
  },
  {
    q: "What is Delivery Performance?",
    a: "After a project wraps, rate the vendor's actual delivery against the same criteria you scored their bid on, plus on-time, on-budget, and satisfaction ratings. Ligament compares the delivery score to the original bid score and generates an AI summary of where the vendor over-delivered or under-delivered. This builds a reliability record that only your company sees on the vendor's page, and it informs AI scoring on that vendor's future bids to you.",
  },
  {
    q: "What are business criteria and procurement requirements?",
    a: "Track each vendor's business designations (MBE, WBE, veteran-owned, and others), insurance coverage, and certificate of insurance on file. Set requirements on an RFP and Ligament flags any bidder who does not meet them, so compliance gaps surface automatically during bid review.",
  },
  {
    q: "How do I get started as a Lead Agency?",
    a: "Sign up as an agency. A person at Ligament reviews each new agency, normally within one business day, and emails you when you can start. Then create your first project, add your vendors, and send your first request.",
  },
]

const partnerFAQs: FAQ[] = [
  {
    q: "Do I need to pay to use Ligament as a vendor?",
    a: "Ligament is completely free for vendors. There are no fees to create a profile, receive RFP invitations, submit bids, or manage active projects. Lead agencies pay for platform access. Vendors never do.",
  },
  {
    q: "How do I join Ligament as a vendor?",
    a: "If a lead agency invites you to bid, you will get a direct platform invitation or a guest link. Either lets you respond right away. You can also sign up directly and complete your profile to become discoverable to agencies looking for vendors.",
  },
  {
    q: "What is the Agency Network page?",
    a: "Agency Network brings your agency relationships into one place across three tabs. My Agencies shows partnerships you already have. Invitations shows pending invitations from lead agencies waiting on your response. Discover lets you search and filter lead agencies and request access to their network.",
  },
  {
    q: "How do I make my profile discoverable to agencies?",
    a: "On your Profile & Capabilities page, turn on \"Allow agencies to discover me on the Marketplace.\" Your profile then appears in the marketplace that lead agencies browse inside Ligament. It is not on the public internet.",
  },
  {
    q: "What information should I include in my profile?",
    a: "Your capabilities, credentials and portfolio, and a reel or work examples showing your best work. Fill in your business criteria too, designations you hold and insurance coverage on file, since agencies can ask for these and look at them when they score bids. The more complete your profile, the more credible you appear.",
  },
  {
    q: "How do I track my bid submissions?",
    a: "Open RFPs shows the requests waiting for your answer. My Bids shows the bids still awaiting a decision, and its History tab shows every bid you have submitted with its outcome.",
  },
  {
    q: "What happens after I win a bid?",
    a: "You will receive an onboarding package with kickoff details, brand guidelines, and project documents. Mark it as reviewed in your portal, and the engagement appears in Delivery & Projects where you submit status updates and track the project through to completion. You send your invoices from Invoices & Payments, and see there whether the agency accepted or returned each one. Ligament records invoices and payments. It does not move money.",
  },
  {
    q: "Can agencies see how I performed on past projects?",
    a: "Only the agency that wrote the review sees it. After a project completes, the lead agency can rate your delivery, on-time, on-budget, satisfaction, and the same criteria they scored your bid on. You can see your completed scores under Delivery & Projects. Other agencies do not see them.",
  },
  {
    q: "Can I share my Ligament profile with agencies outside the platform?",
    a: "Not yet. Your profile can be seen only inside Ligament. It has no public address.",
  },
  {
    q: "What if I submitted a bid through a guest link but want to create an account?",
    a: "You will see a prompt to create a profile with your email pre-filled. Once created, your submitted bid is automatically linked to your new profile, so you keep tracking it, receive the agency's decision, and access onboarding if awarded without resubmitting anything.",
  },
]

const termsFAQs: FAQ[] = [
  {
    q: "What is terms disclosure?",
    a: "Both sides state their standard business terms (payment schedule and net days, kill fee, IP ownership, and rate validity) up front as part of the RFP and bid exchange. Surprises surface before an award decision, not during contract review.",
  },
  {
    q: "Who sees my terms?",
    a: "Disclosure is bilateral and scoped to the exchange. Vendors see an agency's terms on the RFPs they receive; agencies see a vendor's terms alongside their bid. Terms are not published anywhere publicly.",
  },
  {
    q: "What do Firm, Flexible, and Negotiable mean?",
    a: "Each term carries a stance. Firm means this is how we work; Flexible means we can adapt within reason; Negotiable means we expect to discuss it. Stances help both sides see where alignment is easy and where a conversation is needed.",
  },
  {
    q: "Do invited vendors without a Ligament account see terms?",
    a: "Yes. Vendors responding through a guest link get the same disclosure step in their bid form, no account required.",
  },
  {
    q: "Is a terms disclosure a contract?",
    a: "No. Disclosure informs the decision; your contracts still govern the engagement. Ligament surfaces alignment early so contracting goes faster.",
  },
]

function FAQItem({ item }: { item: FAQ }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="border border-white/15 rounded-xl overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen(o => !o)}
        className="w-full flex items-center justify-between gap-4 px-6 py-5 text-left hover:bg-white/5 transition-colors"
      >
        <span className="font-display font-semibold text-white text-base leading-snug">{item.q}</span>
        <ChevronDown className={cn("w-5 h-5 text-white/50 shrink-0 transition-transform", open && "rotate-180")} />
      </button>
      {open && (
        <div className="px-6 pb-5 text-white/75 text-sm leading-relaxed border-t border-white/10 pt-4">
          {item.a}
        </div>
      )}
    </div>
  )
}

export default function FAQPage() {
  const [activeTab, setActiveTab] = useState<Tab>("general")

  const tabs: { key: Tab; label: string }[] = [
    { key: "general", label: "General" },
    { key: "lead", label: "For lead agencies" },
    { key: "partner", label: "For vendors" },
    { key: "terms", label: "Terms & Disclosure" },
  ]

  const faqs: Record<Tab, FAQ[]> = {
    general: generalFAQs,
    lead: leadFAQs,
    partner: partnerFAQs,
    terms: termsFAQs,
  }

  return (
    <div className="min-h-screen bg-[#081F1F] text-white">
      <header className="max-w-6xl mx-auto px-6 py-6 flex items-center justify-between">
        <Link href="/">
          <LigamentLogo size="md" variant="primary" />
        </Link>
        <Link href="/" className="text-sm text-white/80 hover:text-white transition-colors">
          Back to home
        </Link>
      </header>

      <main className="max-w-3xl mx-auto px-6 py-16">
        <div className="text-center mb-12">
          <h1 className="font-display font-black text-5xl mb-4">Frequently Asked Questions</h1>
          <p className="text-white/70 max-w-xl mx-auto">
            Everything you need to know about Ligament, for agencies on both sides of the partnership.
          </p>
        </div>

        {/* Tab bar */}
        <div className="flex gap-2 mb-10 flex-wrap justify-center">
          {tabs.map(t => (
            <button
              key={t.key}
              type="button"
              onClick={() => setActiveTab(t.key)}
              className={cn(
                "px-5 py-2.5 rounded-full font-mono text-xs uppercase tracking-wider transition-colors",
                activeTab === t.key
                  ? "bg-[#C8F53C] text-[#0C3535] font-bold"
                  : "border border-white/20 text-white/70 hover:border-white/40 hover:text-white"
              )}
            >
              {t.label}
            </button>
          ))}
        </div>

        {/* FAQ list */}
        <div className="space-y-3">
          {faqs[activeTab].map((item, i) => (
            <FAQItem key={i} item={item} />
          ))}
        </div>

        <div className="text-center mt-14">
          <p className="text-white/50 text-sm mb-4">Still have questions?</p>
          <Link
            href="/auth/login"
            className="font-mono text-xs text-white/70 hover:text-white transition-colors underline underline-offset-4"
          >
            Log in to your account
          </Link>
          <span className="text-white/30 mx-3">·</span>
          <Link
            href="/pricing"
            className="font-mono text-xs text-white/70 hover:text-white transition-colors underline underline-offset-4"
          >
            View pricing
          </Link>
          <span className="text-white/30 mx-3">·</span>
          <Link
            href="/contact"
            className="font-mono text-xs text-white/70 hover:text-white transition-colors underline underline-offset-4"
          >
            Write to us
          </Link>
        </div>
      </main>

      <footer className="border-t border-white/10 py-6">
        <div className="max-w-3xl mx-auto px-6 flex items-center justify-center gap-3">
          <Link href="/terms" className="font-mono text-2xs text-white/50 hover:text-white transition-colors">
            Terms
          </Link>
          <span className="text-white/25">|</span>
          <Link href="/privacy" className="font-mono text-2xs text-white/50 hover:text-white transition-colors">
            Privacy
          </Link>
        </div>
      </footer>
    </div>
  )
}
