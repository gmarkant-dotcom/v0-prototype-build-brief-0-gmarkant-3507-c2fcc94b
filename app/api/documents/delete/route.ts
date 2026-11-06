import { del } from '@vercel/blob'
import { requireAuth } from "@/lib/api-auth"
import { type NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { proveProjectDocumentFile } from '@/lib/server/storage-ownership'

export async function DELETE(request: NextRequest) {
  try {
    const auth = await requireAuth()
    if (!auth.authorized) return auth.response
    const { user, supabase } = auth

    const { documentId } = await request.json()

    if (!documentId) {
      return NextResponse.json({ error: 'Document ID required' }, { status: 400 })
    }

    // Get document - only the uploader can delete
    const { data: document, error } = await supabase
      .from('project_documents')
      .select('id, project_id, assignment_id, blob_path, blob_url, uploaded_by')
      .eq('id', documentId)
      .eq('uploaded_by', user.id)
      .single()

    if (error || !document) {
      return NextResponse.json({ error: 'Document not found or access denied' }, { status: 404 })
    }

    // Ruling 10: being the uploader proves the ROW is the caller's, not the file. blob_url must
    // be our store's URL for this row's own blob_path, under projects/{project_id}/..., or a
    // vendor could point its row at an agency file on the same project and have it deleted.
    const file = proveProjectDocumentFile(document)
    if (!file) {
      console.error('[api/documents/delete] blob outside document scope', { documentId, userId: user.id })
      return NextResponse.json({ error: 'Document not found or access denied' }, { status: 404 })
    }

    // Delete from Blob storage
    await del(file.url)

    // Delete from database
    await supabase
      .from('project_documents')
      .delete()
      .eq('id', documentId)

    return NextResponse.json({ success: true })
  } catch (error) {
    console.error('Delete error:', error)
    return NextResponse.json({ error: 'Delete failed' }, { status: 500 })
  }
}
