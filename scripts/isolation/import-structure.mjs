// Refreshes scripts/isolation/structure.sql from a captured structure file:
//   node scripts/isolation/import-structure.mjs /path/to/structure.sql
// The file holds names and rules only. The self-check of the capture (a list of checksums) is left out, and
// anything that looks like a row, an address or a key stops the import.
import fs from "node:fs"

const from = process.argv[2]
if (!from) throw new Error("Say which structure file to import.")
const text = fs.readFileSync(from, "utf8").replace(/DO \$check\$[\s\S]*?\$check\$;\n/, "")
const outsideFunctions = text.replace(/AS \$(\w*)\$[\s\S]*?\$\1\$;/g, "")
const wrong = [
  [/^\s*(INSERT INTO|COPY)\b/im, outsideFunctions, "a row of data"],
  [/[\w.+-]+@[\w-]+\.(com|co|net|org|io)\b/i, text, "an email address"],
  [/\beyJ[\w-]{10,}|\bsb_(secret|publishable)_|\bsk-[\w-]{10,}/, text, "a key"],
].find(([shape, where]) => shape.test(where))
if (wrong) throw new Error(`Not imported: the file seems to hold ${wrong[2]}.`)
fs.writeFileSync(new URL("./structure.sql", import.meta.url), text)
console.log(`Imported ${text.split("\n").length} lines.`)
