import { del } from '@vercel/blob'
import { requireAuth } from "@/lib/api-auth"
import { type NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { proveProjectDocumentFile } from '@/lib/server/storage-ownership'
import { DB_REFUSAL_FORBIDDEN, dbRefusalResponse } from '@/lib/server/db-refusal'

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

    // Ruling 42: delete the ROW first and check it. The file used to go first and the row's
    // result was never read, so a refused row delete left a row pointing at a deleted file and
    // still answered success. Row level security filters a refused DELETE to zero rows rather
    // than raising, so zero rows is a refusal too.
    const { data: deleted, error: deleteError } = await supabase
      .from('project_documents')
      .delete()
      .eq('id', documentId)
      .select('id')

    if (deleteError) {
      console.error('[api/documents/delete] row delete failed', { documentId, code: deleteError.code })
      return dbRefusalResponse(deleteError) ?? NextResponse.json({ error: 'Delete failed' }, { status: 500 })
    }
    if (!deleted || deleted.length === 0) {
      return NextResponse.json({ error: DB_REFUSAL_FORBIDDEN }, { status: 403 })
    }

    // Delete from Blob storage. A failure here leaves an orphaned file, never a dangling row.
    try {
      await del(file.url)
    } catch (blobError) {
      console.error('[api/documents/delete] blob delete failed after the row was removed', {
        documentId,
        message: blobError instanceof Error ? blobError.message : String(blobError),
      })
    }

    return NextResponse.json({ success: true })
  } catch (error) {
    console.error('[documents/delete] Delete error:', error)
    return dbRefusalResponse(error) ?? NextResponse.json({ error: 'Delete failed' }, { status: 500 })
  }
}
