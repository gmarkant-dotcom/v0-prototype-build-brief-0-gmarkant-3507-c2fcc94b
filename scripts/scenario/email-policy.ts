/** Typed access to the one email policy in email-policy.cjs (shared with the server preload). */
import { createRequire } from "node:module"

export type EmailDecision = "allow" | "capture-only" | "stop"

type PolicyModule = {
  decide: (address: string, allow: readonly string[], captureOnly: readonly string[]) => EmailDecision
  recipientsOf: (payload: unknown) => { field: "to" | "cc" | "bcc"; address: string }[]
  bareAddress: (address: string) => string
}

const policy = createRequire(__filename)("./email-policy.cjs") as PolicyModule

export const decideRecipient = policy.decide
export const recipientsOf = policy.recipientsOf
export const bareAddress = policy.bareAddress
