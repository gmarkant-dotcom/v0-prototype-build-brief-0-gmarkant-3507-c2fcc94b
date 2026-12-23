/**
 * What one request to the free-text AI route may contain, and how long its answer may be. A cap per
 * request only: monthly counting is a separate question and is not done here.
 */

/** Characters in one request, everything in the messages counted. The same as a master brief. */
export const AI_CHAT_MAX_CHARS = 100_000
export const AI_CHAT_MAX_MESSAGES = 50
/** About 3,000 words: longer than any document this route is asked to write. */
export const AI_CHAT_MAX_OUTPUT_TOKENS = 4096

export type AiChatCheck = { ok: true } | { ok: false; status: 400 | 413; message: string }

export function checkAiChatMessages(messages: unknown): AiChatCheck {
  if (!Array.isArray(messages) || messages.length === 0) {
    return { ok: false, status: 400, message: "Send at least one message." }
  }
  if (messages.length > AI_CHAT_MAX_MESSAGES) {
    return { ok: false, status: 413, message: `This conversation is too long. Please keep it to ${AI_CHAT_MAX_MESSAGES} messages.` }
  }
  for (const message of messages) {
    const parts = (message as { parts?: unknown } | null)?.parts
    if (!Array.isArray(parts)) return { ok: false, status: 400, message: "A message could not be read." }
    // A linked file would be fetched at any size, so the character count below would not hold.
    if (parts.some((part) => (part as { type?: unknown } | null)?.type === "file")) {
      return { ok: false, status: 400, message: "Files cannot be sent here. Please paste the text instead." }
    }
  }
  if (JSON.stringify(messages).length > AI_CHAT_MAX_CHARS) {
    return { ok: false, status: 413, message: "This text is too long. Please keep it to 100,000 characters." }
  }
  return { ok: true }
}
