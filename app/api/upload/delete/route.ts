import { del } from '@vercel/blob'
import { requireAuth } from "@/lib/api-auth"
import { type NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { parseOurBlobUrl } from '@/lib/server/storage-ownership'

export async function DELETE(request: NextRequest) {
  try {
    const auth = await requireAuth()
    if (!auth.authorized) return auth.response
    const { user, supabase } = auth

    const { url } = await request.json()

    if (!url) {
      return NextResponse.json({ error: 'No URL provided' }, { status: 400 })
    }

    // Only THIS deployment's store, parsed with no traversal. del() receives the canonical URL
    // that the ownership rule below was checked against, never the raw request value.
    const ref = parseOurBlobUrl(url)
    if (!ref) {
      return NextResponse.json({ error: 'Not found' }, { status: 404 })
    }

    const parts = ref.segments
    const ownedByUser =
      // upload route: {folder}/{userId}/{timestamp-filename}
      (parts.length >= 2 && parts[1] === user.id) ||
      // partner rfp uploads: partner-rfp-bids/{partnerId}/{inboxId}/{file}
      (parts.length >= 3 && parts[0] === 'partner-rfp-bids' && parts[1] === user.id)

    if (!ownedByUser) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    }

    await del(ref.target)

    return NextResponse.json({ success: true })
  } catch (error) {
    console.error('[upload/delete] Delete error:', error)
    return NextResponse.json({ error: 'Delete failed' }, { status: 500 })
  }
}
