/**
 * Entry point for the scenario tool. See docs/scenario-tool.md.
 *
 *   pnpm scenario:serve [--with-ai]            start the app locally against staging, email captured
 *   pnpm scenario:create --stage <stage>       build a project up to a stage
 *   pnpm scenario:trace  [--stage <stage>]     the same run, printing what each stage wrote
 *   pnpm scenario:smoke  [--stage <stage>]     the same run with assertions; exit 1 on any failure
 *   pnpm scenario:smoke  --only <group>        one group of checks on a fresh draft, about a minute
 *   pnpm scenario:smoke  --only stranger       two companies nobody prepared, from sign-up to a closed project
 *   pnpm scenario:clean  [--run <id>]          remove one run's data, by its recorded ids
 *   pnpm scenario:count                        read-only: how many rows every table holds
 *   pnpm scenario:show                         no network: the runs still on staging and who to sign in as
 *
 * The target gate (safety.ts) runs first in every command that uses the network, before the first call.
 */
import { LATE_GROUPS, ONLY_GROUPS, STAGES, type StageName } from "./scenario"

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`)
  return i >= 0 ? process.argv[i + 1] : undefined
}

async function main(): Promise<number> {
  const command = process.argv[2]
  const stageArg = arg("stage")
  if (stageArg && !STAGES.includes(stageArg as StageName)) {
    console.error(`--stage must be one of: ${STAGES.join(", ")}`)
    return 2
  }

  switch (command) {
    case "serve": {
      const { serve } = await import("./serve")
      serve(process.argv.includes("--with-ai"))
      return -1
    }
    case "create":
    case "trace":
    case "smoke": {
      if (command === "create" && !stageArg) {
        console.error(`scenario:create needs --stage (${STAGES.join(" | ")})`)
        return 2
      }
      const { runScenario, printSummary } = await import("./runner")
      const only = arg("only")
      if (only && (command !== "smoke" || !(ONLY_GROUPS[only] || LATE_GROUPS[only] || only === "stranger"))) {
        console.error(`--only goes with smoke and must be one of: ${Object.keys({ ...ONLY_GROUPS, ...LATE_GROUPS }).join(", ")}, stranger`)
        return 2
      }
      const outcome = await runScenario(command, (stageArg as StageName) || (only && !LATE_GROUPS[only] ? "draft" : "delivery"), only)
      printSummary(outcome, command)
      if (command === "smoke") return outcome.failed ? 1 : 0
      return outcome.stoppedAt ? 1 : 0
    }
    case "clean": {
      const { clean } = await import("./clean")
      return (await clean(arg("run"))) ? 0 : 1
    }
    case "count": {
      const { printCounts } = await import("./census")
      await printCounts()
      return 0
    }
    case "show": {
      const { show } = await import("./show")
      show()
      return 0
    }
    default:
      console.error("usage: scenario <serve|create|trace|smoke|clean|count|show> [--stage <stage>] [--run <id>] [--with-ai]")
      return 2
  }
}

main()
  .then((code) => {
    if (code >= 0) process.exit(code)
  })
  .catch((e) => {
    console.error(e instanceof Error ? e.message : String(e))
    process.exit(2)
  })
