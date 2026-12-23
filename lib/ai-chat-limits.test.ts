/** Tests for lib/ai-chat-limits.ts. Run: npx -y tsx lib/ai-chat-limits.test.ts */
import assert from "node:assert"
import { AI_CHAT_MAX_CHARS, AI_CHAT_MAX_MESSAGES, checkAiChatMessages } from "./ai-chat-limits"

const text = (t: string) => ({ id: "1", role: "user", parts: [{ type: "text", text: t }] })
const status = (messages: unknown) => {
  const r = checkAiChatMessages(messages)
  return r.ok ? 200 : r.status
}
const cases: [string, unknown, number][] = [
  ["one short message", [text("Draft a brief")], 200],
  ["a long brief", [text("a".repeat(AI_CHAT_MAX_CHARS - 1000))], 200],
  ["one message over the limit", [text("a".repeat(AI_CHAT_MAX_CHARS + 1))], 413],
  ["many messages over the limit together", Array.from({ length: 20 }, () => text("a".repeat(6000))), 413],
  ["text hidden in another field", [{ ...text("hi"), metadata: "a".repeat(AI_CHAT_MAX_CHARS) }], 413],
  ["the most messages allowed", Array.from({ length: AI_CHAT_MAX_MESSAGES }, () => text("hi")), 200],
  ["one message too many", Array.from({ length: AI_CHAT_MAX_MESSAGES + 1 }, () => text("hi")), 413],
  ["a file", [{ id: "1", role: "user", parts: [{ type: "file", mediaType: "application/pdf", url: "https://example.com/a.pdf" }] }], 400],
  ["nothing", undefined, 400],
  ["an empty list", [], 400],
  ["text in place of a list", "hello", 400],
  ["a message with no parts", [{ role: "user" }], 400],
  ["an empty entry", [null], 400],
]
for (const [label, messages, expected] of cases) assert.strictEqual(status(messages), expected, label)
console.log(`ai-chat-limits: ${cases.length} passed`)
