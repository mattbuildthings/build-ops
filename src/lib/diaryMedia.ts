import { useEffect, useRef, useState } from 'react';
import { supabase } from './supabase';

/**
 * Loadable URLs for diary voice notes and site photos.
 *
 * `diary-assets` is private (migration
 * 20261117_lock_down_diary_assets_bucket.sql), so what gets stored in
 * `diary_entries.voice_url` / `photo_url` / `entry_photos.photo_url` is a
 * storage PATH, and a short-lived signed URL is minted at render time. The
 * column names still say `_url` because the migration rules are
 * additive-only and renaming them would break existing readers; treat their
 * contents as a *reference*, which `resolve()` turns into something an
 * <img> or <audio> can actually load.
 *
 * getPublicUrl() must not come back here. It does not fail on a private
 * bucket -- it returns a well-formed URL that 403s on load, so it writes
 * dead links that look fine in the database and only break in front of a
 * foreman holding a phone.
 *
 * Three reference shapes exist in the wild and all three have to keep
 * working:
 *
 *   data:image/jpeg;base64,...   the offline/upload-failure fallback. Already
 *                                loadable; passed through untouched.
 *   https://…/diary-assets/x   legacy rows written while the bucket was
 *                                public. The path is recovered from the URL
 *                                and re-signed, so old rows start working
 *                                again rather than 403ing forever.
 *   photos/1699.../photo.jpg     what is written from now on.
 */

const BUCKET = 'diary-assets';

/** An hour: long enough to read an entry, short enough that a copied link dies. */
const TTL_SECONDS = 60 * 60;

/** Re-sign comfortably before expiry, so a page left open on a site office desk keeps working. */
const RESIGN_AFTER_MS = 45 * 60 * 1000;

/** Already-loadable inline data, from the upload-failure fallback. */
export function isInlineMedia(ref: string | null | undefined): boolean {
  return !!ref && ref.startsWith('data:');
}

/**
 * The storage path a reference points at, or null if it is inline data or an
 * off-bucket URL. Used both for signing and for deleting an entry's files.
 */
export function storagePathFor(ref: string | null | undefined): string | null {
  if (!ref) return null;
  if (isInlineMedia(ref)) return null;

  const marker = `/${BUCKET}/`;
  const idx = ref.indexOf(marker);
  if (idx !== -1) {
    // Legacy public URL. Strip the sign/public prefix and any query string
    // a signed URL would carry.
    const tail = ref.slice(idx + marker.length).split('?')[0];
    return decodeURIComponent(tail) || null;
  }

  // Any other absolute URL is not ours and cannot be signed.
  if (/^[a-z][a-z0-9+.-]*:/i.test(ref)) return null;

  return ref.replace(/^\/+/, '') || null;
}

/**
 * Sign a batch of references in one round trip.
 *
 * The returned map is keyed by the reference as stored, so a caller looks up
 * exactly what it holds. Inline data maps to itself. A reference that cannot
 * be signed is absent from the map rather than mapped to a broken URL, which
 * lets the caller show a placeholder instead of a dead image.
 */
export async function signDiaryMedia(refs: Array<string | null | undefined>): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  const pathToRefs = new Map<string, string[]>();

  for (const ref of refs) {
    if (!ref || out[ref]) continue;
    if (isInlineMedia(ref)) {
      out[ref] = ref;
      continue;
    }
    const path = storagePathFor(ref);
    if (!path) continue;
    const existing = pathToRefs.get(path);
    if (existing) existing.push(ref);
    else pathToRefs.set(path, [ref]);
  }

  const paths = [...pathToRefs.keys()];
  if (paths.length === 0) return out;

  const { data, error } = await supabase.storage.from(BUCKET).createSignedUrls(paths, TTL_SECONDS);
  if (error) {
    console.warn('Could not sign diary media:', error.message);
    return out;
  }

  for (const row of data ?? []) {
    if (!row.signedUrl || !row.path) continue;
    for (const ref of pathToRefs.get(row.path) ?? []) out[ref] = row.signedUrl;
  }
  return out;
}

/** One reference, for a code path that has no list to batch with. */
export async function resolveDiaryMedia(ref: string | null | undefined): Promise<string | null> {
  if (!ref) return null;
  const signed = await signDiaryMedia([ref]);
  return signed[ref] ?? null;
}

/**
 * Signed URLs for whatever references a screen is currently showing.
 *
 * Keyed by reference, so render sites read `media[entry.photo_url]`. Returns
 * an empty map on the first render and fills in once signing resolves, so
 * callers must tolerate a missing key -- which they have to anyway, for
 * references that fail to sign.
 */
export function useSignedDiaryMedia(refs: Array<string | null | undefined>): Record<string, string> {
  const [media, setMedia] = useState<Record<string, string>>({});
  /** When each reference was signed, so expiring ones get re-signed. */
  const signedAt = useRef<Record<string, number>>({});
  const [generation, setGeneration] = useState(0);

  // A stable dependency: the hook is called with a fresh array every render.
  const key = refs.filter(Boolean).sort().join('\u0000');

  useEffect(() => {
    const wanted = key ? key.split('\u0000') : [];
    const now = Date.now();
    const missing = wanted.filter((ref) => {
      const at = signedAt.current[ref];
      return at === undefined || now - at > RESIGN_AFTER_MS;
    });
    if (missing.length === 0) return;

    let cancelled = false;
    void signDiaryMedia(missing).then((signed) => {
      if (cancelled) return;
      const at = Date.now();
      for (const ref of missing) signedAt.current[ref] = at;
      setMedia((prev) => ({ ...prev, ...signed }));
    });

    return () => {
      cancelled = true;
    };
  }, [key, generation]);

  // Nudge the effect periodically so a long-open screen re-signs before its
  // URLs expire, rather than silently decaying into broken images.
  useEffect(() => {
    const timer = window.setInterval(() => setGeneration((g) => g + 1), RESIGN_AFTER_MS);
    return () => window.clearInterval(timer);
  }, []);

  return media;
}
