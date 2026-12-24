// The attack test. Compares what each kind of person can do with the committed list, and fails on ANY difference.
//
//   node scripts/isolation/run.mjs                 compare with expected.txt, exit 1 on a difference
//   node scripts/isolation/run.mjs --write         write expected.txt again; read the difference before committing it
//   node scripts/isolation/run.mjs --up-to=130     print what was true after an older migration, compare nothing
//   --engine=/a/folder                             where the database engine is, when it is not installed here
//
// No network, no live data: the structure comes from structure.sql and the migration files.
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { attack, callable } from "./attack.mjs"
import { targeted } from "./targeted.mjs"
import { world } from "./world.mjs"

const here = path.dirname(fileURLToPath(import.meta.url))
const file = path.join(here, "expected.txt")
const older = process.argv.find((a) => a.startsWith("--up-to="))?.slice("--up-to=".length)
const upTo = older ? Number(older) : 999

// The engine is one enormous line: without this, Node prints all of it above the message.
process.on("uncaughtException", (e) => {
  const at = (e.stack ?? "").split("\n").filter((l) => /isolation\/\w+\.mjs/.test(l)).join("\n")
  const near = e.query ? String(e.query).slice(Math.max(0, Number(e.position ?? 1) - 200), Number(e.position ?? 1) + 200) : ""
  console.error(`FAIL. ${String(e.message).slice(0, 600)}\n${e.detail ?? ""}\n${e.where ?? ""}\n${at}\n...${near}...`)
  process.exit(1)
})

const w = await world({ upTo })
if (w.problems.length) {
  console.error(`FAIL. These tables got no row, so nothing about them was tested. Teach world.mjs how to fill them:\n  ${w.problems.join("\n  ")}`)
  process.exit(1)
}
const tested = `tables tested | ${w.tables.length}`
const lines = [tested, ...(await attack(w)), ...(await callable(w)), ...(await targeted(w))]

if (older) {
  console.log(lines.join("\n"))
} else if (process.argv.includes("--write")) {
  fs.writeFileSync(file, lines.join("\n") + "\n")
  console.log(`Wrote ${lines.length} lines. Read the difference before committing it.`)
} else {
  const want = fs.readFileSync(file, "utf8").trimEnd().split("\n")
  const gone = want.filter((l) => !lines.includes(l))
  const fresh = lines.filter((l) => !want.includes(l))
  if (gone.length || fresh.length) {
    console.error(`FAIL. ${gone.length} expected lines are not true any more, ${fresh.length} new ones are.\n`)
    for (const l of gone) console.error(`- ${l}`)
    for (const l of fresh) console.error(`+ ${l}`)
    process.exit(1)
  }
  console.log(`PASS. ${lines.length} lines, ${w.tables.length} tables, no difference.`)
}
