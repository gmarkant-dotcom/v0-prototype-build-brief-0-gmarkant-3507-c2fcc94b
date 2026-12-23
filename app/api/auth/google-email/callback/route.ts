import { GOOGLE_MAILBOX } from "@/lib/google-email"
import { finishMailboxConnect } from "@/lib/server/mailbox-connect"

export const dynamic = "force-dynamic"
export const runtime = "nodejs"

// This address is registered with Google. Do not move it.
export async function GET(request: Request) {
  return finishMailboxConnect(request, GOOGLE_MAILBOX)
}
