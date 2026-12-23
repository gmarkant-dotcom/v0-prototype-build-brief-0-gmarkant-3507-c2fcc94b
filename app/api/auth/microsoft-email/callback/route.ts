import { MICROSOFT_MAILBOX } from "@/lib/microsoft-email"
import { finishMailboxConnect } from "@/lib/server/mailbox-connect"

export const dynamic = "force-dynamic"
export const runtime = "nodejs"

// This address is registered with Microsoft. Do not move it.
export async function GET(request: Request) {
  return finishMailboxConnect(request, MICROSOFT_MAILBOX)
}
