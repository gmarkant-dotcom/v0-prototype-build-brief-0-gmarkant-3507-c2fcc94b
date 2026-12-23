import { MICROSOFT_MAILBOX } from "@/lib/microsoft-email"
import { startMailboxConnect } from "@/lib/server/mailbox-connect"

export const dynamic = "force-dynamic"
export const runtime = "nodejs"

export async function GET(request: Request) {
  return startMailboxConnect(request, MICROSOFT_MAILBOX)
}
