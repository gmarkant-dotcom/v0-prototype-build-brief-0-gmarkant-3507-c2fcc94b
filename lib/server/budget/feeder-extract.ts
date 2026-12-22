import { generateText, Output } from "ai"
import { anthropic } from "@ai-sdk/anthropic"
import { extractionPrompt, generationSchema, type CategoryRef, type LineRef } from "@/lib/budget/feeder/extraction"
import type { FeederContentType } from "@/lib/budget/feeder/constants"

/**
 * THE ONE MODEL CALL OF THE FEEDER. Same provider pattern as the repo's AI routes (@ai-sdk/anthropic,
 * ANTHROPIC_API_KEY, the model string app/api/agency/budget/.../suggest-categories uses).
 *
 *  - The model is given NO TOOLS. Its only output is a structured object, which the caller parses
 *    again with the fixed schemas in lib/budget/feeder/extraction.ts before anything is written.
 *  - It is sent the file and the project's live category and line NAMES under short keys. No project
 *    name, client, organization, user, amount or id.
 *  - Nothing from the document or the answer is logged: a failure is reported by the caller as a code.
 *
 * Returns the raw structured output (untrusted), or throws.
 */
export async function extractReceipts(input: {
  bytes: Uint8Array
  contentType: FeederContentType
  categories: CategoryRef[]
  lines: LineRef[]
  signal?: AbortSignal
}): Promise<unknown> {
  const { system, prompt } = extractionPrompt(input.categories, input.lines)
  const result = await generateText({
    model: anthropic("claude-sonnet-4-6"),
    output: Output.object({ schema: generationSchema }),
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
    maxOutputTokens: 16000,
    abortSignal: input.signal,
  })
  return result.output
}
