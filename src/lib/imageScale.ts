/**
 * Downscaling, shared by the receipt and diary photo paths.
 *
 * Lived in expenseMedia.ts until the diary needed it too. A phone camera
 * hands back a 3-6MB JPEG; ten of those on one entry is 30-60MB of upload
 * over a jobsite connection, and the same again sitting in IndexedDB when the
 * capture happens offline. Neither path should move the raw file.
 */

/** Receipts: just above Gemini's 2,576px high-resolution ceiling, so printed invoice text stays crisp. */
export const OCR_MAX_EDGE = 2500;

/**
 * Site photos: a record of what the wall looked like, not something a model
 * has to read 8pt text off. 1600px keeps detail a person can judge while
 * cutting a typical camera JPEG by roughly an order of magnitude.
 */
export const PHOTO_MAX_EDGE = 1600;

/**
 * Scale the long edge down to `maxEdge`, re-encoding as JPEG.
 *
 * Never scales up: a photo already smaller than the limit is returned
 * re-encoded at the requested quality, not stretched.
 *
 * Quality matters differently per caller. Below about 0.8 a dot-matrix
 * receipt starts to smear, which is why OCR uses 0.9; a site photo is fine at
 * 0.85 and meaningfully smaller for it.
 */
export async function downscaleImage(
  file: Blob,
  maxEdge = OCR_MAX_EDGE,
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

export function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}
