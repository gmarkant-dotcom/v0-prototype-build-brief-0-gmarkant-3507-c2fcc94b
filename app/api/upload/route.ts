import { put } from '@vercel/blob'
import { type NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { validateUploadFile } from '@/lib/upload-validation'
import { canUploadFiles, resolveCallerWriteOrgId } from '@/lib/entitlements'
import { orgScopedLibraryFolder } from '@/lib/vercel-blob-url'

// Folders routed to the public Supabase 'avatars' bucket (images only, public by design)
const SUPABASE_AVATAR_FOLDERS = new Set(['avatars', 'logos', 'agency-logos', 'partner-logos'])

// Folders routed to private Vercel Blob storage
const PRIVATE_BLOB_FOLDERS = new Set([
  'documents',
  'agency-documents',
  'agency-library',
  'agency-onboarding',
  'onboarding-project',
  'partner-onboarding',
])

// Reference materials are shown to guests without an account. They are stored privately like every other
// file (the store takes no public ones) and open for a guest through /api/rfp/guest/file, which checks
// that the file is listed on that guest's own link. Callers pass "reference-materials/{agencyId}" or "reference-materials/{agencyId}/{projectId}".
// The client's {agencyId} is NOT used in the stored path: see the per-organization prefix below.
const REFERENCE_MATERIALS_PREFIX = 'reference-materials'
const REFERENCE_MATERIALS_PATTERN = /^reference-materials\/[a-zA-Z0-9_-]+(\/[a-zA-Z0-9_-]+)?$/

type FolderRouting = { storage: 'supabase-avatar' } | { storage: 'blob-private' } | { storage: 'reference-materials' }

function resolveFolderRouting(folder: string): FolderRouting | null {
  if (SUPABASE_AVATAR_FOLDERS.has(folder)) return { storage: 'supabase-avatar' }
  if (PRIVATE_BLOB_FOLDERS.has(folder)) return { storage: 'blob-private' }
  if (folder.startsWith(REFERENCE_MATERIALS_PREFIX) && REFERENCE_MATERIALS_PATTERN.test(folder)) {
    return { storage: 'reference-materials' }
  }
  return null
}

export async function POST(request: NextRequest) {
  try {
    const route = '/api/upload'
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    // 079: entitlement moves onto the organization. Read the org's entitlement here rather
    // than this member's profile flag, and key it with agencyEntitlementId(user.id).
    const { data: profile } = await supabase
      .from('profiles')
      .select('role, active_role, is_admin')
      .eq('id', user.id)
      .single()
    console.log('[api] start', { route, method: 'POST', userId: user.id, role: profile?.role ?? null })

    // The vendor side uploads free. The agency side needs an entitlement, which the
    // previous expression never actually required - it allowed role === 'agency'
    // outright, so this 403 was unreachable for every authenticated caller.
    // 092: the agency half reads the ACTING ORGANIZATION's organizations.is_paid. The
    // vendor branch returns before any organizations read - vendor access is free.
    if (!(await canUploadFiles(profile, user.id, supabase))) {
      return NextResponse.json({ error: 'Upgrade to upload files' }, { status: 403 })
    }

    const formData = await request.formData()
    const file = formData.get('file') as File
    const folder = formData.get('folder') as string || 'documents'

    if (!file) {
      return NextResponse.json({ error: 'No file provided' }, { status: 400 })
    }

    const routing = resolveFolderRouting(folder)
    if (!routing) {
      return NextResponse.json({ error: 'Invalid folder' }, { status: 400 })
    }

    // A logo goes to a bucket anyone can read, so nothing but an image may go there.
    const validation = validateUploadFile(file, routing.storage === 'supabase-avatar' ? 'image' : 'document')
    if (!validation.ok) {
      return NextResponse.json({ error: validation.message }, { status: 400 })
    }

    const timestamp = Date.now()

    if (routing.storage === 'supabase-avatar') {
      const ext = file.name.split('.').pop() || 'jpg'
      const filename = `${user.id}/${timestamp}.${ext}`
      const { data, error } = await supabase.storage
        .from('avatars')
        .upload(filename, file, { upsert: true, contentType: file.type })

      if (error) {
        console.error('[api/upload] supabase storage error', error)
        return NextResponse.json({ error: 'Upload failed' }, { status: 500 })
      }

      const { data: publicUrlData } = supabase.storage
        .from('avatars')
        .getPublicUrl(filename)

      console.log('[api] success', { route, method: 'POST', userId: user.id, role: profile?.role ?? null, pathname: filename })
      return NextResponse.json({
        url: publicUrlData.publicUrl,
        pathname: filename,
        filename: file.name,
        size: file.size,
        contentType: file.type,
      })
    }

    // Library blobs are written under the caller's ACTING ORGANIZATION, resolved from org_members
    // on the session and never from the request. agency_library_documents POST/PATCH accept a
    // blob URL only under `{folder}/org/{that org}/`, so this prefix is what stops a row from
    // pointing at another tenant's file (lib/vercel-blob-url.ts, libraryBlobPathForOrg).
    let storedFolder = folder
    let storedName = file.name
    const isReferenceMaterials = routing.storage === 'reference-materials'
    if (folder === 'agency-library' || isReferenceMaterials) {
      const orgId = await resolveCallerWriteOrgId(user.id, supabase)
      if (!orgId) {
        return NextResponse.json({ error: 'Your account is not linked to an organization yet' }, { status: 403 })
      }
      const projectId = isReferenceMaterials ? folder.split('/')[2] ?? null : null
      storedFolder = orgScopedLibraryFolder(isReferenceMaterials ? 'reference-materials' : 'agency-library', orgId, projectId)
      // A separator in the name would shift the uploader segment the path rules read.
      storedName = file.name.replace(/[\\/]/g, '_')
    }

    const filename = `${storedFolder}/${user.id}/${timestamp}-${storedName}`
    const blob = await put(filename, file, { access: 'private' })

    console.log('[api] success', { route, method: 'POST', userId: user.id, role: profile?.role ?? null, pathname: blob.pathname })
    return NextResponse.json({
      url: blob.url,
      pathname: blob.pathname,
      filename: file.name,
      size: file.size,
      contentType: blob.contentType,
    })
  } catch (error) {
    console.error('[api] failure', {
      route: '/api/upload',
      method: 'POST',
      code: 500,
      message: error instanceof Error ? error.message : String(error),
    })
    return NextResponse.json({ error: 'Upload failed' }, { status: 500 })
  }
}
