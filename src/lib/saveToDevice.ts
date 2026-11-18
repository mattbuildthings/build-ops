/**
 * Hand the original photos back to the phone's own photo library.
 *
 * `<input type="file" capture="environment">` does NOT save what it captures
 * to the camera roll. On iOS Safari the camera opens inside the browser and
 * the image goes only to the page, and there is no web API that can write to
 * Photos. So a photo taken in the app is gone the moment the entry is saved,
 * and only the downscaled copy survives in Supabase.
 *
 * The Web Share API is the one route a browser has to the system photo
 * library: iOS shows "Save N Images" in the share sheet, Android offers the
 * gallery among the share targets. It needs a user gesture, so this is always
 * driven by a button -- it cannot be done silently on capture.
 *
 * Where sharing files is unsupported, each file is downloaded instead. On a
 * desktop that lands in Downloads; on iOS it goes to Files rather than Photos,
 * which is worse but still keeps the original off the one device that is about
 * to discard it.
 */

export type SaveOutcome = 'shared' | 'downloaded' | 'cancelled' | 'unsupported';

/** True when this browser can hand files to the system share sheet. */
export function canShareFiles(files: File[]): boolean {
  if (typeof navigator === 'undefined' || typeof navigator.canShare !== 'function') return false;
  try {
    return navigator.canShare({ files });
  } catch {
    return false;
  }
}

/**
 * Offer `files` to the photo library, falling back to downloads.
 *
 * Returns what actually happened rather than a boolean, because "the person
 * dismissed the share sheet" and "this browser cannot do it" need different
 * things said to them.
 */
export async function saveFilesToDevice(files: File[]): Promise<SaveOutcome> {
  if (files.length === 0) return 'cancelled';

  if (canShareFiles(files)) {
    try {
      await navigator.share({ files });
      return 'shared';
    } catch (err) {
      // AbortError is the person closing the sheet, which is not a failure.
      if (err instanceof DOMException && err.name === 'AbortError') return 'cancelled';
      console.warn('Share failed; falling back to download:', err);
    }
  }

  const supportsDownload = typeof document !== 'undefined' && 'download' in document.createElement('a');
  if (!supportsDownload) return 'unsupported';

  for (const file of files) {
    const url = URL.createObjectURL(file);
    const a = document.createElement('a');
    a.href = url;
    a.download = file.name || 'anh-hien-truong.jpg';
    document.body.appendChild(a);
    a.click();
    a.remove();
    // Revoke on the next tick: revoking synchronously can cancel the download
    // before the browser has read the blob.
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return 'downloaded';
}
