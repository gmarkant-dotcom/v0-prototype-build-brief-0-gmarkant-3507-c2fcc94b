import { GOOGLE_MAILBOX } from "@/lib/google-email"
import { startMailboxConnect } from "@/lib/server/mailbox-connect"

export const dynamic = "force-dynamic"
export const runtime = "nodejs"

export async function GET(request: Request) {
  return startMailboxConnect(request, GOOGLE_MAILBOX)
}
