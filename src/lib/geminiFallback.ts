import { supabase } from './supabase';
import { getAccessToken } from './session';
import { ExtractedData } from './types';
import { blobToBase64, uploadMediaToSupabase } from './offlineStore';
import { t } from './i18n';

/**
 * Transcription & extraction via the Vercel serverless /api routes ONLY.
 * This NEVER calls Gemini directly from the browser -- the Gemini API key must
 * stay server-side. If either serverless call fails, the failure is thrown and
 * surfaced, never swallowed behind a fake success.
 *
 * HOW AUDIO REACHES /api/transcribe
 * ---------------------------------
 * The recording is uploaded to the private diary-assets bucket first and the
 * route is sent only its storage path. It used to be sent inline as base64,
 * which failed for anything over Vercel's 4.5MB request-body cap: the platform
 * rejects such a request at the edge with a bare `413
 * FUNCTION_PAYLOAD_TOO_LARGE` HTML page, before the handler runs, so nothing
 * was logged and the person saw an unreadable error. A few minutes of phone
 * audio was enough. Inline remains only as the fallback when the upload itself
 * fails, and only for recordings small enough to fit.
 */

/** Inline fallback ceiling, matching MAX_AUDIO_BASE64_CHARS on the server. */
const MAX_INLINE_BASE64_CHARS = 3_500_000;

function stripDataUrl(audioBase64: string): string {
  return audioBase64.includes(';base64,') ? audioBase64.split(';base64,')[1] : audioBase64;
}

/**
 * Every /api call below must carry the signed-in user's token.
 *
 * The routes used to accept an unauthenticated POST -- a plain `curl` to
 * /api/extract returned a full extraction and billed it to the project's Gemini
 * key. They now return 401 without a valid token, and the token is also what
 * the per-user daily call ceiling counts against.
 */
async function authHeaders(): Promise<Record<string, string>> {
  const accessToken = await getAccessToken();
  return {
    'Content-Type': 'application/json',
    ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {})
  };
}

/**
 * Turns a failed /api response into a message a person can act on. The route's
 * own JSON error is used when there is one; a non-JSON body (Vercel's edge
 * pages, e.g. the 413) is reduced to its first line rather than shown as HTML.
 */
async function apiError(res: Response, route: string): Promise<Error> {
  const raw = await res.text().catch(() => '');
  let detail = '';
  let code = '';
  try {
    const body = JSON.parse(raw);
    detail = body?.error || '';
    code = body?.code || '';
  } catch {
    detail = raw.split('\n').map((l) => l.trim()).filter(Boolean)[0] || '';
  }
  const reason =
    res.status === 401
      ? t('Phiên đăng nhập đã hết hạn — hãy đăng xuất và đăng nhập lại.')
      : res.status === 413 || code === 'audio_too_large'
        ? t('Bản ghi âm quá dài để xử lý. Hãy chia thành các đoạn ngắn hơn.')
        : res.status === 429
          ? t('Đã dùng hết lượt AI hôm nay cho tài khoản này. Thử lại vào ngày mai.')
          : res.status === 504 || res.status === 502
            ? t('AI phản hồi quá chậm. Thử lại sau ít phút.')
            : detail || t('Lỗi không xác định');
  return new Error(`${reason} (${route} ${res.status}${detail && reason !== detail ? `: ${detail}` : ''})`);
}

export interface AnalysisResult {
  text?: string;
  extracted_data?: ExtractedData;
  /** Storage path of the uploaded recording, so saving can reuse it. */
  audioPath?: string | null;
  error?: string;
}

type AudioSource = { audioPath: string } | { audioBase64: string; mimeType: string };

async function callTranscribe(source: AudioSource, extra: Record<string, unknown> = {}): Promise<string> {
  const res = await fetch('/api/transcribe', {
    method: 'POST',
    headers: await authHeaders(),
    body: JSON.stringify({ ...source, ...extra })
  });
  if (!res.ok) throw await apiError(res, '/api/transcribe');
  const data = await res.json();
  if (!data.text) throw new Error(t('AI không nghe được nội dung nào trong bản ghi âm.') + ' (/api/transcribe)');
  return data.text as string;
}

async function callExtract(transcription: string, extra: Record<string, unknown> = {}): Promise<ExtractedData> {
  const res = await fetch('/api/extract', {
    method: 'POST',
    headers: await authHeaders(),
    body: JSON.stringify({ transcription, ...extra })
  });
  if (!res.ok) throw await apiError(res, '/api/extract');
  return (await res.json()) as ExtractedData;
}

/**
 * Uploads a recording and returns how /api/transcribe should receive it: by
 * path when the upload worked, inline when it did not but the file is small,
 * otherwise an error saying why.
 */
async function audioSourceFor(blob: Blob): Promise<{ source: AudioSource; audioPath: string | null }> {
  const audioPath = await uploadMediaToSupabase(blob, 'voice-memos', 'voice.mp4');
  if (audioPath) return { source: { audioPath }, audioPath };

  const base64 = stripDataUrl(await blobToBase64(blob));
  if (base64.length > MAX_INLINE_BASE64_CHARS) {
    throw new Error(t('Không tải được bản ghi âm lên để xử lý. Kiểm tra kết nối mạng rồi thử lại.'));
  }
  return { source: { audioBase64: base64, mimeType: (blob.type || 'audio/mp4').split(';')[0].trim() }, audioPath: null };
}

/**
 * Analyse a recording WITHOUT creating an entry.
 *
 * This is the capture path. The transcript and the structured extraction come
 * back to the browser so a human can read and correct them before the entry is
 * created -- an AI guess at material quantities and headcount should not become
 * part of a contemporaneous record with nobody having looked at it. The
 * recording itself IS uploaded (that is how it reaches the route); its path is
 * returned so saving the entry reuses it instead of uploading twice.
 */
export async function analyzeRecording(blob: Blob): Promise<AnalysisResult> {
  try {
    const { source, audioPath } = await audioSourceFor(blob);
    const text = await callTranscribe(source);
    const extracted = await callExtract(text);
    return { text, extracted_data: extracted, audioPath };
  } catch (err: any) {
    console.error('analyzeRecording failed:', err);
    return { error: err.message || t('Lỗi không xác định') };
  }
}

/** Text-only re-extraction, used when a human edits the transcript in review. */
export async function extractFromText(transcription: string): Promise<AnalysisResult> {
  try {
    return { text: transcription, extracted_data: await callExtract(transcription) };
  } catch (err: any) {
    console.error('extractFromText failed:', err);
    return { error: err.message || t('Lỗi không xác định') };
  }
}

/**
 * Retry path for an entry that already exists in the database but has no
 * transcript (offline sync, or an earlier API failure). Here the routes DO
 * write back, so the user's access token goes with the request. Pass the
 * entry's stored path when it has one; inline audio only for legacy entries
 * whose recording lives in a data: URL.
 */
export async function processAudioWithGemini(entryId: string, source: AudioSource): Promise<AnalysisResult> {
  const accessToken = await getAccessToken();
  try {
    if ('audioBase64' in source) {
      const base64 = stripDataUrl(source.audioBase64);
      if (base64.length > MAX_INLINE_BASE64_CHARS) {
        throw new Error(t('Bản ghi âm quá dài để xử lý. Hãy chia thành các đoạn ngắn hơn.'));
      }
      source = { audioBase64: base64, mimeType: (source.mimeType || 'audio/mp4').split(';')[0].trim() };
    }
    const text = await callTranscribe(source, { entryId, accessToken });
    const extracted = await callExtract(text, { entryId, accessToken });
    return { text, extracted_data: extracted };
  } catch (err: any) {
    console.error('processAudioWithGemini failed:', err);
    // Surface the failure on the entry itself instead of leaving it silently blank.
    await supabase.from('diary_entries').update({ status: 'error' }).eq('id', entryId);
    return { error: err.message || t('Lỗi không xác định') };
  }
}
