/** Tests for lib/server/shared-secret.ts. Run: npx -y tsx lib/server/shared-secret.test.ts */
import assert from "node:assert"
import { sharedSecretMatches } from "./shared-secret"

const cases: [string, string | null | undefined, string | null | undefined, boolean][] = [
  ["the same value", "fictional-value", "fictional-value", true],
  ["a different value of the same length", "fictional-valuE", "fictional-value", false],
  ["a shorter value", "fictional", "fictional-value", false],
  ["a longer value", "fictional-value-and-more", "fictional-value", false],
  ["nothing sent", null, "fictional-value", false],
  ["an empty value sent", "", "fictional-value", false],
  ["nothing configured", "fictional-value", undefined, false],
  ["nothing configured and nothing sent", null, undefined, false],
  ["both empty", "", "", false],
  ["letters outside plain English", "clé-fictive", "clé-fictive", true],
]
for (const [label, provided, expected, answer] of cases) {
  assert.strictEqual(sharedSecretMatches(provided, expected), answer, label)
}
console.log(`shared-secret: ${cases.length} passed`)
