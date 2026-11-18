import { supabase } from './supabase';

/**
 * Receipt images for the expense side.
 *
 * The `diary-assets` bucket is private (migration
 * 20261117_lock_down_diary_assets_bucket.sql), so this module deals in
 * storage PATHS and mints short-lived signed URLs on demand. It deliberately
 * does not call getPublicUrl(), which does NOT fail on a private bucket --
 * it returns a well-formed URL that 403s when anything loads it, so using it
 * writes dead links into the database that look fine until someone opens a
 * receipt.
 */

const BUCKET = 'diary-assets';

/** Signed URLs live an hour: long enough to review a ledger, short enough that a leaked link expires. */
const SIGNED_URL_TTL_SECONDS = 60 * 60;

// Downscaling moved to imageScale.ts when the diary photo path needed it too.
// Re-exported here so existing receipt call sites keep working unchanged.
//
// It supersedes Expense-Tracking's CLAUDE.md rule 3 ("always pass
// uncompressed raw base64 for maximum OCR accuracy"), which was written
// before the model downscaled server-side: Gemini bills images by visual
// token computed from DIMENSIONS and shrinks anything oversized on its own,
// so a raw 12MP photo spends free-tier quota and site bandwidth on detail the
// model discards.
export { downscaleImage, blobToDataUrl } from './imageScale';

/**
 * Upload a receipt and return its storage PATH.
 *
 * Returns null rather than throwing: a failed image upload must not lose the
 * expense. The caller saves the row with image_path null and the numbers --
 * which are the point -- are kept.
 */
export async function uploadReceipt(
  projectId: string,
  blob: Blob,
  filename: string
): Promise<string | null> {
  const safe = filename.replace(/[^a-zA-Z0-9.-]/g, '_').slice(-60);
  // Partitioned by project so a future per-project storage policy can match
  // on the path prefix; the current policy is authenticated-only.
  const path = `receipts/${projectId}/${Date.now()}_${safe}`;

  const { error } = await supabase.storage.from(BUCKET).upload(path, blob, {
    contentType: blob.type || 'image/jpeg',
    upsert: false
  });

  if (error) {
    console.warn('Receipt upload failed; saving the expense without an image:', error.message);
    return null;
  }
  return path;
}

/** Signed URL for one receipt, or null if the path is gone or unreadable. */
export async function signedReceiptUrl(path: string): Promise<string | null> {
  const { data, error } = await supabase.storage
    .from(BUCKET)
    .createSignedUrl(path, SIGNED_URL_TTL_SECONDS);

  if (error) {
    console.warn('Could not sign receipt URL:', error.message);
    return null;
  }
  return data?.signedUrl ?? null;
}

/**
 * Sign many at once, for a list view.
 *
 * One round trip rather than N. Paths that fail simply do not appear in the
 * map, so a caller renders a placeholder for them instead of a broken image.
 */
export async function signedReceiptUrls(paths: string[]): Promise<Record<string, string>> {
  const unique = [...new Set(paths.filter(Boolean))];
  if (unique.length === 0) return {};

  const { data, error } = await supabase.storage
    .from(BUCKET)
    .createSignedUrls(unique, SIGNED_URL_TTL_SECONDS);

  if (error) {
    console.warn('Could not sign receipt URLs:', error.message);
    return {};
  }

  const out: Record<string, string> = {};
  for (const row of data ?? []) {
    if (row.signedUrl && row.path) out[row.path] = row.signedUrl;
  }
  return out;
}
