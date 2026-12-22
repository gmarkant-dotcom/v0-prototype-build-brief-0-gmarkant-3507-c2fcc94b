/**
 * Plain assertion test for lib/budget/open-tab.ts. No framework:
 *   npx -y tsx lib/budget/open-tab.test.ts
 *
 * A stand-in window records the order of events. It cannot prove what Safari does with the click.
 */
import assert from "node:assert/strict"
import { TAB_BLOCKED_TEXT, openFetchedLink } from "./open-tab"

let passed = 0
function check(label: string, actual: unknown, expected: unknown) {
  assert.deepStrictEqual(actual, expected, `${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`)
  passed++
}

function fakeWindow(opts: { blocked?: boolean; closedByUser?: boolean } = {}) {
  const log: string[] = []
  const tab = {
    closed: opts.closedByUser ?? false,
    set opener(v: unknown) {
      log.push(`opener ${v}`)
    },
    close: () => void log.push("close"),
    location: { replace: (url: string) => void log.push(`go ${url}`) },
  }
  const win = {
    open: (url: string, target: string) => {
      log.push(`open "${url}" ${target}`)
      return opts.blocked ? null : tab
    },
    location: { origin: "https://app.example.test" },
  }
  return { win: win as unknown as Parameters<typeof openFetchedLink>[1], log }
}

async function main() {
  const good = fakeWindow()
  const pending = openFetchedLink(async () => {
    good.log.push("fetch")
    return "/api/file?exp=1&sig=ab"
  }, good.win)
  check("the tab opens inside the click, before anything is awaited", good.log[0], 'open "" _blank')
  await pending
  check("opener is cut before the address is fetched or loaded", good.log, ['open "" _blank', "opener null", "fetch", "go https://app.example.test/api/file?exp=1&sig=ab"])

  const failing = fakeWindow()
  await assert.rejects(openFetchedLink(async () => Promise.reject(new Error("Not found")), failing.win), /Not found/)
  check("a failed link closes the empty tab", failing.log, ['open "" _blank', "opener null", "close"])

  const blocked = fakeWindow({ blocked: true })
  await assert.rejects(openFetchedLink(async () => (blocked.log.push("fetch"), "/x"), blocked.win), new RegExp(TAB_BLOCKED_TEXT.slice(0, 30)))
  check("a blocked tab fetches nothing", blocked.log, ['open "" _blank'])

  const closed = fakeWindow({ closedByUser: true })
  await openFetchedLink(async () => "/x", closed.win)
  check("a tab the user closed is left alone", closed.log, ['open "" _blank', "opener null"])

  for (const bad of ["https://other.example.test/x", "//other.example.test/x", "javascript:alert(1)"]) {
    const w = fakeWindow()
    await assert.rejects(openFetchedLink(async () => bad, w.win))
    check(`an address outside this site is refused: ${bad}`, w.log.at(-1), "close")
  }

  console.log(`open-tab.test.ts: ${passed} passed`)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
