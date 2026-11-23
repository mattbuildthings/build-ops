/**
 * Pure audio MIME-type normalization, filename mapping, and magic-byte sniffing.
 *
 * Shared by both browser code (CaptureRoute, geminiFallback, offlineStore) and
 * the Vercel serverless route (api/transcribe.ts), so this module must stay
 * pure ES/Uint8Array with zero browser-only or Node-only imports.
 *
 * Why magic-byte sniffing exists:
 * Chrome/Android typically record `audio/webm`, while Safari/iOS record
 * `audio/mp4`. Earlier uploads always named every file `voice.mp4` and dropped
 * `mimeType` when sending `audioPath` to `/api/transcribe`, so non-MP4 audio
 * could be sent to Gemini labelled as `audio/mp4` (triggering 400 Invalid
 * Argument). Sniffing the container header guarantees Gemini receives the true
 * MIME type of the bytes, even for legacy recordings already in storage.
 */

const MIME_ALIASES: Record<string, string> = {
  'video/mp4': 'audio/mp4',
  'audio/m4a': 'audio/mp4',
  'audio/x-m4a': 'audio/mp4',
  'audio/mp4a-latm': 'audio/mp4',
  'video/webm': 'audio/webm',
  'audio/x-wav': 'audio/wav',
  'audio/wave': 'audio/wav',
  'audio/mpeg': 'audio/mp3',
  'audio/x-aac': 'audio/aac',
  'audio/x-flac': 'audio/flac',
  'application/ogg': 'audio/ogg'
};

const EXT_BY_MIME: Record<string, string> = {
  'audio/webm': 'webm',
  'audio/ogg': 'ogg',
  'audio/aac': 'aac',
  'audio/wav': 'wav',
  'audio/mp3': 'mp3',
  'audio/flac': 'flac',
  'audio/mp4': 'mp4'
};

/** Strips `;codecs=...` parameters and normalizes browser MIME quirks. */
export function normalizeAudioMime(mime?: string | null): string {
  if (!mime || typeof mime !== 'string') return '';
  const base = mime.split(';')[0].trim().toLowerCase();
  if (!base) return '';
  if (MIME_ALIASES[base]) return MIME_ALIASES[base];
  if (base.startsWith('audio/')) return base;
  return '';
}

/** Picks a storage filename whose extension matches the recorded audio MIME type. */
export function audioFilenameForMime(mime?: string | null): string {
  const normalized = normalizeAudioMime(mime);
  const ext = EXT_BY_MIME[normalized] || 'mp4';
  return `voice.${ext}`;
}

/** Detects common audio container formats directly from their leading magic bytes. */
export function sniffAudioMime(bytes: Uint8Array): string | null {
  if (!bytes || bytes.length < 4) return null;

  // WebM / Matroska (EBML header: 1A 45 DF A3)
  if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) {
    return 'audio/webm';
  }

  // Ogg container ("OggS")
  if (bytes[0] === 0x4f && bytes[1] === 0x67 && bytes[2] === 0x67 && bytes[3] === 0x53) {
    return 'audio/ogg';
  }

  // FLAC ("fLaC")
  if (bytes[0] === 0x66 && bytes[1] === 0x4c && bytes[2] === 0x61 && bytes[3] === 0x43) {
    return 'audio/flac';
  }

  // WAV ("RIFF....WAVE")
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x41 &&
    bytes[10] === 0x56 &&
    bytes[11] === 0x45
  ) {
    return 'audio/wav';
  }

  // ISO BMFF / MP4 / M4A ("....ftyp")
  if (
    bytes.length >= 8 &&
    bytes[4] === 0x66 &&
    bytes[5] === 0x74 &&
    bytes[6] === 0x79 &&
    bytes[7] === 0x70
  ) {
    return 'audio/mp4';
  }

  // MP3 with ID3 tag ("ID3")
  if (bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) {
    return 'audio/mp3';
  }

  // ADTS AAC frame sync (FFF0 / FFF1 / FFF8 / FFF9 — layer bits must be 00)
  if (bytes[0] === 0xff && (bytes[1] & 0xf6) === 0xf0) {
    return 'audio/aac';
  }

  // Raw MPEG audio frame sync (MP3)
  if (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0) {
    return 'audio/mp3';
  }

  return null;
}

/**
 * Resolves the MIME type to send to Gemini: magic bytes win over headers/hints
 * because the actual bytes are ground truth.
 */
export function resolveAudioMime(
  bytes: Uint8Array,
  ...candidates: Array<string | null | undefined>
): string {
  const sniffed = sniffAudioMime(bytes);
  if (sniffed) return sniffed;
  for (const candidate of candidates) {
    const normalized = normalizeAudioMime(candidate);
    if (normalized) return normalized;
  }
  return 'audio/mp4';
}
