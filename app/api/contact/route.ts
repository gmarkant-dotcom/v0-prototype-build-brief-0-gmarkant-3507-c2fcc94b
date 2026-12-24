import { createClient } from "@supabase/supabase-js"
import { type NextRequest, NextResponse } from "next/server"
import { buildBrandedEmailHtml, sendTransactionalEmail } from "@/lib/email"
import { CONTACT_NOT_SENT, contactOutcome, contactTooLong } from "@/lib/contact-outcome"
import { isMissingColumn } from "@/lib/server/db-missing"

/**
 * Public marketing lead capture. Uses service role only to insert into contact_submissions;
 * no end-user session. This is the table's only writer: 128 removes the public insert. Rate limiting should live at edge/WAF if abuse becomes an issue.
 */
export async function POST(request: NextRequest) {
  const productLabels: Record<string, string> = {
    starter: "Starter",
    professional: "Professional",
    enterprise: "Enterprise",
    not_sure: "Not sure yet",
    demo: "Demo Request",
  }

  try {
    const body = await request.json()
    const { name, title, email, phone, companyType, companySize, interestedProduct, message, plan } = body
    const { fullName, workEmail, companyName, role } = body
    const normalizedName = fullName || name
    const normalizedEmail = workEmail || email
    const normalizedCompanyType = companyType || role || "Not provided"
    const normalizedCompanySize = companySize || "Not provided"
    const normalizedTitle = title || role || "Not provided"
    const selectedProduct = interestedProduct || plan || "general"

    console.log("[api/contact] start", {
      hasName: !!normalizedName,
      hasEmail: !!normalizedEmail,
      selectedProduct,
      hasStructuredLeadFields: !!(title && companyType && companySize),
      hasMessage: !!message,
    })

    if (!normalizedName || !normalizedEmail) {
      return NextResponse.json({ error: "Name and email are required" }, { status: 400 })
    }

    const messageText = String(message ?? "").trim()
    const companyText = String(companyName ?? "").trim()
    const tooLong = contactTooLong(messageText, companyText)
    if (tooLong) return NextResponse.json({ error: tooLong }, { status: 400 })

    // Store in Supabase
    let savedInFull = false
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
    const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY
    
    if (supabaseUrl && supabaseServiceKey) {
      try {
        const supabase = createClient(supabaseUrl, supabaseServiceKey)
        const row = {
          name: normalizedName,
          title: normalizedTitle,
          email: normalizedEmail,
          phone: phone || null,
          company_type: normalizedCompanyType,
          company_size: normalizedCompanySize,
          interested_product: selectedProduct,
        }
        let { error: dbError } = await supabase
          .from("contact_submissions")
          .insert({ ...row, message: messageText || null, company_name: companyText || null })
        savedInFull = !dbError
        // Before migration 128 the two columns do not exist: keep the record it could always hold.
        if (isMissingColumn(dbError)) ({ error: dbError } = await supabase.from("contact_submissions").insert(row))

        if (dbError) {
          console.log("[api/contact] database save failed", { message: dbError.message })
        } else {
          console.log("[api/contact] database save success", { savedInFull })
        }
      } catch (dbErr) {
        console.log("[api/contact] database connection error", {
          message: dbErr instanceof Error ? dbErr.message : String(dbErr),
        })
      }
    } else {
      console.log("[api/contact] supabase not configured, skipping database save")
    }

    // The email is the main path: it is what tells the team somebody wrote.
    let emailAccepted = false
    try {
      const interested = productLabels[selectedProduct] || selectedProduct
      const contactBody = [
        `Interested in: ${interested}`,
        "",
        `Name: ${normalizedName}`,
        `Title or role: ${normalizedTitle}`,
        `Email: ${normalizedEmail}`,
        `Phone: ${phone || "Not provided"}`,
        `Company: ${companyText || "Not provided"}`,
        `Company type: ${normalizedCompanyType}`,
        `Company size: ${normalizedCompanySize}`,
        `Message: ${messageText || "Not provided"}`,
        "",
        `Submitted at: ${new Date().toLocaleString("en-US")}`,
      ].join("\n")
      emailAccepted = await sendTransactionalEmail({
        to: "hello@withligament.com",
        // Answering the email answers the person who wrote.
        ...(/^[^\s@<>",;]+@[^\s@<>",;]+\.[^\s@<>",;]+$/.test(String(normalizedEmail).trim()) ? { replyTo: String(normalizedEmail).trim() } : {}),
        subject: `New Contact: ${normalizedName} - ${interested}`,
        html: buildBrandedEmailHtml({
          title: "New contact form submission",
          recipientName: "Ligament team",
          body: contactBody,
        }),
      })
    } catch (emailErr) {
      console.log("[api/contact] email sending exception", {
        message: emailErr instanceof Error ? emailErr.message : String(emailErr),
      })
    }

    if (!emailAccepted && savedInFull) {
      console.error("[api/contact] the email was not accepted; the message is only in contact_submissions")
    }
    const outcome = contactOutcome(emailAccepted, savedInFull)
    console.log("[api/contact] done", { selectedProduct, emailAccepted, savedInFull })
    return NextResponse.json(outcome.body, { status: outcome.status })
  } catch (error) {
    console.error("[api/contact] failure", {
      message: error instanceof Error ? error.message : String(error),
    })
    return NextResponse.json({ error: CONTACT_NOT_SENT }, { status: 500 })
  }
}
