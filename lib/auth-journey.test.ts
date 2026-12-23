/** npx tsx lib/auth-journey.test.ts */
import { invitationPath, journeyDestination, readJourney, withJourney } from "./auth-journey"

let failed = 0
function check(name: string, actual: unknown, expected: unknown) {
  if (JSON.stringify(actual) === JSON.stringify(expected)) return
  failed++
  console.error(`FAIL ${name}: got ${JSON.stringify(actual)}, expected ${JSON.stringify(expected)}`)
}

const token = "3f0c2a52-0000-4000-8000-1234567890ab"
const read = (qs: string) => readJourney(new URLSearchParams(qs))

const full = read(`invite=${token}&email=Casey%40Example.com&nda=required&scope=Film+%26+edit&agency=Harbor&next=%2Fpartner%2Frfps`)
check("email is lower case", full.email, "casey@example.com")
check("an invitation wins over a return path", journeyDestination(full), invitationPath(token))

// Sign-up to sign-in to forgotten password and back: nothing is lost on the way.
const passed = read(withJourney("/auth/login", full).split("?")[1])
check("everything survives one hop", passed, full)
check("and a second", read(withJourney("/auth/sign-up", passed).split("?")[1]), full)
check("extra replaces", read(withJourney("/x", full, { email: "a@b.co" }).split("?")[1]).email, "a@b.co")

check("nothing carried", withJourney("/auth/login", read("")), "/auth/login")
check("nothing to do", journeyDestination(read("")), "")
check("a pool invitation", journeyDestination(read("invite_type=partnership")), "/partner/invitations")
check("redirect is read as next", journeyDestination(read("redirect=%2Fagency%2Fpool")), "/agency/pool")
check("the invitation page as return path", read(`next=${encodeURIComponent(invitationPath(token))}`).invite, token)
for (const bad of ["https://evil.example", "//evil.example", "/a/../b", "\\evil"]) {
  check(`return path refused: ${bad}`, journeyDestination(read(`next=${encodeURIComponent(bad)}`)), "")
}
check("a token that is not one is dropped", read("invite=../../x").invite, "")

if (failed) process.exit(1)
console.log("auth-journey: all checks passed")
