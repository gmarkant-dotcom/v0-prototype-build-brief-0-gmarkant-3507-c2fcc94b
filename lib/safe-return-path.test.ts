/**
 * Plain assertion test for lib/safe-return-path.ts. No test framework, run with:
 *   npx -y tsx lib/safe-return-path.test.ts
 */
import assert from "node:assert/strict"
import { safeReturnPath } from "./safe-return-path"

let passed = 0
function check(value: unknown, expected: string) {
  assert.equal(safeReturnPath(value, "/fallback"), expected, `for ${JSON.stringify(value)}`)
  passed++
}

// Every return address the site itself builds keeps working, unchanged.
for (const path of [
  "/",
  "/agency",
  "/agency/pool",
  "/agency/pool?import=email",
  "/agency/settings/profile",
  "/partner/rfps",
  "/partner/rfps/33333333-3333-4333-8333-333333333333?nda=required",
  "/partner/invitations",
  "/partner/network",
  "/join/Abc_123-xyz~",
  "/auth/reset-password",
  "/agency/projects/1?tab=docs&next=%2Fagency%2Fpool#files",
  "/partner/rfps?note=a%20b",
  "/files/my%20brief.pdf",
  "/agency?q=https://example.test/page",
]) {
  check(path, path)
}

// Everything else falls back.
for (const value of [
  null,
  undefined,
  "",
  42,
  "agency/pool",
  "https://example.test/",
  "//example.test",
  "///example.test",
  "/a//b",
  "/\\example.test",
  "\\\\example.test",
  "/a\\b",
  "/%2fexample.test",
  "/%2F%2Fexample.test",
  "/%5cexample.test",
  "/%5C%5Cexample.test",
  "/%252fexample.test",
  "/%25252525252fexample.test",
  "/a%2f..%2fb",
  "/./example.test",
  "/.//example.test",
  "/../example.test",
  "/%2e%2e/example.test",
  "/%09/example.test",
  "/\t/example.test",
  "/\n/example.test",
  " /agency",
  "/%zz",
  "/%00",
  "@example.test",
  ".example.test",
  "javascript:void(0)",
  "data:text/plain,hello",
  `/${"a".repeat(2001)}`,
]) {
  check(value, "/fallback")
}

console.log(`safe-return-path: ${passed} assertions passed`)
