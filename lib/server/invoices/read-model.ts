import { generateText, Output } from "ai"
import { anthropic } from "@ai-sdk/anthropic"
import { invoiceGenerationSchema, invoicePrompt } from "@/lib/invoices/reading"
import type { CategoryRef, LineRef } from "@/lib/budget/feeder/extraction"
import type { FeederContentType } from "@/lib/budget/feeder/constants"

/**
 * THE ONE MODEL CALL FOR A VENDOR'S INVOICE. The same protections as the feeder's
 * (lib/server/budget/feeder-extract.ts): no tools, a fixed schema, the file and category names only,
 * nothing logged. The vendor's name, its claim, the project and the budget are not sent.
 * Returns the raw structured output (untrusted), or throws.
 */
export async function readInvoiceFile(input: {
  bytes: Uint8Array
  contentType: FeederContentType
  categories: CategoryRef[]
  lines: LineRef[]
  signal?: AbortSignal
}): Promise<unknown> {
  const { system, prompt } = invoicePrompt(input.categories, input.lines)
  const result = await generateText({
    model: anthropic("claude-sonnet-4-6"),
    output: Output.object({ schema: invoiceGenerationSchema }),
    system,
    messages: [
      {
        role: "user",
        content: [
          { type: "file", data: input.bytes, mediaType: input.contentType },
          { type: "text", text: prompt },
        ],
      },
    ],
    temperature: 0,
    maxOutputTokens: 2000,
    abortSignal: input.signal,
  })
  return result.output
}
