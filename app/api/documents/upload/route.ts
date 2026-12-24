import { resolveCallerOrgIds, callerOwnsOrg } from "@/lib/entitlements"
import { put } from '@vercel/blob'
import { requireAuth } from "@/lib/api-auth"
import { type NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { validateDocumentUploadFile } from '@/lib/upload-validation'
import { dbRefusalResponse } from '@/lib/server/db-refusal'

export async function POST(request: NextRequest) {
  try {
    const auth = await requireAuth()
    if (!auth.authorized) return auth.response
    const { user, supabase } = auth

    // 079: an organization column is not a user id. Reads scope to the caller's memberships.
    const callerOrgIds = await resolveCallerOrgIds(user.id, supabase)

    const formData = await request.formData()
    const file = formData.get('file') as File
    const projectId = formData.get('projectId') as string
    const assignmentId = formData.get('assignmentId') as string | null
    const documentType = formData.get('documentType') as string
    const visibility = formData.get('visibility') as string || 'assignment'

    if (!file || !projectId || !documentType) {
      return NextResponse.json({ error: 'Missing required fields' }, { status: 400 })
    }

    const validation = validateDocumentUploadFile(file)
    if (!validation.ok) {
      return NextResponse.json({ error: validation.message }, { status: 400 })
    }

    // Is the caller the project's agency? 126: a vendor cannot read the project row, so no row means
    // "not the agency", and the assignment checks below decide a vendor's access.
    const { data: project } = await supabase
      .from('projects')
      .select('id, org_id')
      .eq('id', projectId)
      .maybeSingle()
    const isAgency = callerOwnsOrg(callerOrgIds, project?.org_id)

    if (assignmentId) {
      if (isAgency) {
        const { data: pa } = await supabase
          .from('project_assignments')
          .select('id')
          .eq('id', assignmentId)
          .eq('project_id', projectId)
          .maybeSingle()
        if (!pa) {
          return NextResponse.json({ error: 'Assignment not found for this project' }, { status: 404 })
        }
      } else {
        const { data: pa } = await supabase
          .from('project_assignments')
          .select('id, partnerships!inner(vendor_org_id)')
          .eq('id', assignmentId)
          .eq('project_id', projectId)
          .in('partnerships.vendor_org_id', callerOrgIds)
          .maybeSingle()
        if (!pa) {
          return NextResponse.json({ error: 'Access denied' }, { status: 403 })
        }
      }
    }

    if (!isAgency) {
      // Check if user is an assigned partner
      const { data: assignment } = await supabase
        .from('project_assignments')
        .select('id, partnership_id, partnerships!inner(vendor_org_id)')
        .eq('project_id', projectId)
        .in('partnerships.vendor_org_id', callerOrgIds)
        .single()

      if (!assignment) {
        return NextResponse.json({ error: 'Access denied' }, { status: 403 })
      }
    }

    // Create secure path: projects/{projectId}/assignments/{assignmentId}/{timestamp}_{filename}
    const timestamp = Date.now()
    const safeName = file.name.replace(/[^a-zA-Z0-9.-]/g, '_')
    const blobPath = assignmentId 
      ? `projects/${projectId}/assignments/${assignmentId}/${timestamp}_${safeName}`
      : `projects/${projectId}/shared/${timestamp}_${safeName}`

    // Upload to private Blob storage
    const blob = await put(blobPath, file, {
      access: 'private',
    })

    // Store document record in database
    const { data: document, error: dbError } = await supabase
      .from('project_documents')
      .insert({
        project_id: projectId,
        assignment_id: assignmentId || null,
        uploaded_by: user.id,
        name: file.name,
        file_type: validation.mimeType,
        file_size: file.size,
        blob_url: blob.url,
        blob_path: blob.pathname,
        document_type: documentType,
        visibility: visibility,
      })
      .select()
      .single()

    if (dbError) {
      console.error('[documents/upload] Database error:', dbError)
      return dbRefusalResponse(dbError) ?? NextResponse.json({ error: 'Failed to save document record' }, { status: 500 })
    }

    return NextResponse.json({ 
      success: true,
      document: {
        id: document.id,
        name: document.name,
        file_type: document.file_type,
        file_size: document.file_size,
        document_type: document.document_type,
        created_at: document.created_at,
      }
    })
  } catch (error) {
    console.error('[documents/upload] Upload error:', error)
    return NextResponse.json({ error: 'Upload failed' }, { status: 500 })
  }
}
