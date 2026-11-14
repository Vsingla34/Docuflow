// AUDIT fix C9 (Code Review and Change Report, Phase 3): "Missing lifecycle capabilities" --
// Attachments & Photos slice. Pure helpers for validating a file before it's uploaded to the
// 'asset-attachments' storage bucket, and for presenting what's already uploaded. Kept separate
// from store/AssetStore.tsx (already flagged by the audit's own D4 finding as an oversized god
// file) and from pages/AssetRegister.tsx so the validation rules have unit test coverage.

export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024; // matches the bucket's own file_size_limit
// in supabase/32_asset_attachments.sql -- kept in sync by hand; the bucket is the real limit,
// this is just so the UI can reject an oversized file before spending an upload round-trip on it.

const PHOTO_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/heic']);

const ALLOWED_MIME_TYPES = new Set([
    ...PHOTO_MIME_TYPES,
    'application/pdf',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
]);

export type AttachmentKind = 'photo' | 'document';

export interface AttachmentValidation {
    ok: boolean;
    error?: string;
    kind?: AttachmentKind;
}

/** What supabase/32_asset_attachments.sql's bucket itself enforces, re-checked client-side so a
 *  rejected file never even starts an upload. */
export const validateAttachmentFile = (file: { type: string; size: number }): AttachmentValidation => {
    if (file.size <= 0) return { ok: false, error: 'That file is empty.' };
    if (file.size > MAX_ATTACHMENT_BYTES) {
        return { ok: false, error: `That file is too large (max ${formatFileSize(MAX_ATTACHMENT_BYTES)}).` };
    }
    if (!ALLOWED_MIME_TYPES.has(file.type)) {
        return { ok: false, error: 'Unsupported file type. Use a photo (JPEG/PNG/WEBP/HEIC), a PDF, or a Word/Excel file.' };
    }
    return { ok: true, kind: PHOTO_MIME_TYPES.has(file.type) ? 'photo' : 'document' };
};

export const formatFileSize = (bytes: number): string => {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

/** The storage object path for a new upload -- <company>/<asset>/<uuid>-<original name>, which is
 *  also exactly what the bucket's RLS policies key off of (the first path segment = company id). */
export const attachmentStoragePath = (companyId: string, assetId: string, fileName: string, uid: string): string => {
    const safeName = fileName.replace(/[^a-zA-Z0-9.\-_]/g, '_');
    return `${companyId}/${assetId}/${uid}-${safeName}`;
};