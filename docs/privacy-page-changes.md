# Sentences the privacy and terms pages need (draft for a lawyer)

Status: draft, 2026-12-23. The pages themselves were **not** changed. Each sentence below describes what the
product does today, checked in the code. The wording is a proposal; a lawyer decides.

## Privacy page (`app/privacy/page.tsx`)

**Section 2, Information We Collect. Add:**

> - Business contact details of people you invite, such as vendors and colleagues, including people who do not
>   have a Ligament account. If you received an invitation, the company that sent it gave us your address.
> - Bids, prices, terms, documents and messages that you send to another company through Ligament.
> - If you choose to connect a Gmail or Outlook mailbox: the senders and recipients, subject lines, attachment
>   names and short previews of messages that look like vendor correspondence, and an encrypted key that lets
>   us read the mailbox until you disconnect it. We do not store the full text of your messages.

Only needed once mailbox import is offered. Google asks for its own statement about limited use as well.

**Section 4, Data Storage and Security. Replace** "Files are stored via Vercel Blob." **with:**

> Documents are kept in private file storage at Vercel. Company logos and profile pictures are kept in public
> storage at Supabase, which means that anyone who has the address of a picture can open it.

**Section 5, AI Processing Disclosure. Replace the first sentence with:**

> Some features send the content you give them to Anthropic to be analyzed. This includes briefs, requests,
> bids and budgets, and can include what another company sent you. AI features start only when you use them,
> except that a summary of a bid is prepared when the agency opens the page with the bid.

**Section 6, Third-Party Services. Add to the list:**

> - Sentry (error reports, which hold the page and the kind of error, not your name, address or content)
> - Google Maps (address suggestions while you type a company address, where offered)
> - Google and Microsoft (only if you connect a mailbox)

**Section 7, Data Sharing. Replace the second sentence with:**

> Ligament exists so that companies can work together, so what you send to another company is shown to that
> company. Agencies you work with see your company profile, contact person, bids, documents and delivery updates.
> Vendors you invite see your company name, the request and the documents you share. A vendor that switches on
> its public listing is shown to every agency on Ligament. Beyond that, we share data only with the providers
> listed above, or when the law requires it.

**Section 8, User Rights. Add:**

> When you ask us to delete data, records that also belong to another company, such as a bid you sent or work
> you were awarded, may be kept by that company.

**Section 10, Data Retention. Add, with periods you choose:**

> We keep an account's data while the account is open and for [period] after it is closed. Guest links stop
> working at the bid date, after at least 72 hours and at most 90 days. Backups are deleted after [period].

## Terms page (`app/terms/page.tsx`)

**Section 5, Subscription and Payment Terms.** It speaks of billing providers and automatic charges. There is no
card form and no automatic billing. **Replace the third sentence with:**

> We agree your plan and price with you in writing and send you an invoice. We do not charge a card
> automatically.

**Section 5, add a sentence about payments between users:**

> Payments between an agency and a vendor happen outside Ligament. Ligament records what the parties say was
> agreed, paid and received. It does not hold or move money.

**Section 8, Confidentiality. Add:**

> Marking a request as confidential asks the vendor for a signed non-disclosure agreement before the request
> opens. Ligament records what the parties confirm. It does not check a signature or give legal advice.

**Section 11, Termination.** It mentions export rights described in your plan. No plan describes them and there
is no export. **Replace the last sentence with:**

> Before access ends you can ask us for a copy of your data, and we will provide it within a reasonable time.

## Two facts to know, not sentences

- Acceptance of the terms is saved with the date in the sign-in record only, without the version of the terms.
  If the terms change, it cannot be shown who accepted which.
- There is no way to tell all users about a change. The terms promise notice in the product or by email.
