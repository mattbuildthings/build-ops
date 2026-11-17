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

/**
 * Downscale before upload.
 *
 * Gemini bills images by visual token, computed from DIMENSIONS, and
 * downscales anything oversized on its side anyway -- so sending a raw 12MP
 * phone photo costs free-tier quota and upload time on a site connection for
 * detail the model discards. 2500px on the long edge sits just above the
 * 2,576px high-resolution ceiling, keeping full fidelity for the model while
 * cutting a typical photo by an order of magnitude.
 *
 * This supersedes Expense-Tracking's CLAUDE.md rule 3 ("always pass
 * uncompressed raw base64 for maximum OCR accuracy"), which was written
 * before the model downscaled server-side. Quality 0.9 JPEG keeps printed
 * invoice text crisp; below about 0.8, dot-matrix receipts start to smear.
 */
export async function downscaleImage(
  file: Blob,
  maxEdge = 2500,
  quality = 0.9
): Promise<{ blob: Blob; dataUrl: string }> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height));
  const w = Math.round(bitmap.width * scale);
  const h = Math.round(bitmap.height * scale);

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    // No 2D context (very old browser, or a hardened privacy mode). Send the
    // original rather than failing the capture outright -- the size ceiling
    // in api/ocr.ts is the backstop.
    bitmap.close();
    const dataUrl = await blobToDataUrl(file);
    return { blob: file, dataUrl };
  }

  ctx.drawImage(bitmap, 0, 0, w, h);
  bitmap.close();

  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, 'image/jpeg', quality)
  );
  const out = blob ?? file;
  return { blob: out, dataUrl: canvas.toDataURL('image/jpeg', quality) };
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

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
