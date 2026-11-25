import { supabase } from './supabase';
import { getAccessToken } from './session';
import { ExtractedData } from './types';
import { blobToBase64, uploadMediaToSupabase } from './offlineStore';
import { audioFilenameForMime, normalizeAudioMime } from './audioMime';
import { t } from './i18n';

/**
 * Transcription & extraction via the Vercel serverless /api routes ONLY.
 * This NEVER calls Gemini directly from the browser -- the Gemini API key must
 * stay server-side. If a serverless call fails, the failure is thrown and
 * surfaced, never swallowed behind a fake success.
 *
 * HOW AUDIO REACHES /api/transcribe
 * ---------------------------------
 * The recording is uploaded to the private diary-assets bucket first and the
 * route is sent only its storage path (plus its normalized MIME type). It used
 * to be sent inline as base64, which failed for anything over Vercel's 4.5MB
 * request-body cap: the platform rejects such a request at the edge with a
 * bare `413 FUNCTION_PAYLOAD_TOO_LARGE` HTML page before the handler runs.
 * Inline remains only as the fallback when the upload itself fails, and only
 * for recordings small enough to fit.
 *
 * ONE CALL INSTEAD OF TWO
 * -----------------------
 * Audio analysis sends `extract: true` to `/api/transcribe`, so Gemini
 * transcribes AND extracts structured diary fields in a single request instead
 * of two back-to-back calls. That halves free-tier RPM/RPD quota usage and
 * end-to-end wait time. `/api/extract` remains for text-only re-extraction
 * when the user edits a transcript or types a note without audio.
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
 * own JSON error, error code, and Gemini model id are included when available;
 * a non-JSON body (Vercel's edge pages, e.g. 413/504) is reduced to its first
 * line rather than shown as HTML.
 */
async function apiError(res: Response, route: string): Promise<Error> {
  const raw = await res.text().catch(() => '');
  let detail = '';
  let code = '';
  let model = '';
  try {
    const body = JSON.parse(raw);
    detail = body?.error || '';
    code = body?.code || '';
    model = body?.model || '';
  } catch {
    detail = raw.split('\n').map((l) => l.trim()).filter(Boolean)[0] || '';
  }

  let reason: string;
  if (res.status === 401) {
    reason = t('Phiên đăng nhập đã hết hạn — hãy đăng xuất và đăng nhập lại.');
  } else if (res.status === 413 || code === 'audio_too_large') {
    reason = t('Bản ghi âm quá dài để xử lý. Hãy chia thành các đoạn ngắn hơn.');
  } else if (code === 'daily_limit_reached') {
    reason = t('Đã dùng hết lượt AI hôm nay cho tài khoản này. Thử lại vào ngày mai.');
  } else if (code === 'gemini_rate_limited' || res.status === 429) {
    reason = t('Gemini API đang chạm giới hạn gói miễn phí (429). Đợi 1 phút rồi thử lại hoặc kiểm tra model đang cấu hình.');
  } else if (code === 'gemini_overloaded' || res.status === 503) {
    reason = t('Model Gemini đang quá tải (503). Thử lại sau ít phút.');
  } else if (code === 'gemini_timeout' || res.status === 504) {
    reason = t('AI phản hồi quá chậm (hết thời gian chờ 60 giây). Thử lại sau ít phút.');
  } else if (code === 'gemini_model_not_found') {
    reason = t('Model Gemini cấu hình không tồn tại (404). Kiểm tra biến GEMINI_MODEL trên Vercel.');
  } else if (code === 'gemini_auth_error') {
    reason = t('Khóa GEMINI_API_KEY trên máy chủ không hợp lệ hoặc không có quyền gọi model này.');
  } else if (res.status === 502) {
    reason = t('AI phản hồi lỗi. Thử lại sau ít phút.');
  } else {
    reason = detail || t('Lỗi không xác định');
  }

  const metaParts = [
    `${route} ${res.status}`,
    model ? `model=${model}` : '',
    code ? code : ''
  ].filter(Boolean);
  const detailSuffix = detail && reason !== detail ? `: ${detail}` : '';
  return new Error(`${reason} (${metaParts.join(' · ')}${detailSuffix})`);
}

export interface AnalysisResult {
  text?: string;
  extracted_data?: ExtractedData;
  /** Storage path of the uploaded recording, so saving can reuse it. */
  audioPath?: string | null;
  error?: string;
}

type AudioSource =
  | { audioPath: string; mimeType?: string }
  | { audioBase64: string; mimeType: string };

async function callTranscribeAndExtract(
  source: AudioSource,
  extra: Record<string, unknown> = {}
): Promise<{ text: string; extracted_data: ExtractedData }> {
  const res = await fetch('/api/transcribe', {
    method: 'POST',
    headers: await authHeaders(),
    body: JSON.stringify({ ...source, ...extra, extract: true })
  });
  if (!res.ok) throw await apiError(res, '/api/transcribe');
  const data = await res.json();
  if (!data.text) {
    throw new Error(t('AI không nghe được nội dung nào trong bản ghi âm.') + ' (/api/transcribe)');
  }
  return {
    text: data.text as string,
    extracted_data: (data.extracted_data || {}) as ExtractedData
  };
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
  const mimeType = normalizeAudioMime(blob.type) || 'audio/mp4';
  const filename = audioFilenameForMime(mimeType);
  const audioPath = await uploadMediaToSupabase(blob, 'voice-memos', filename);
  if (audioPath) return { source: { audioPath, mimeType }, audioPath };

  const base64 = stripDataUrl(await blobToBase64(blob));
  if (base64.length > MAX_INLINE_BASE64_CHARS) {
    throw new Error(t('Không tải được bản ghi âm lên để xử lý. Kiểm tra kết nối mạng rồi thử lại.'));
  }
  return { source: { audioBase64: base64, mimeType }, audioPath: null };
}

/**
 * Analyse a recording WITHOUT creating an entry.
 *
 * Uses one combined `/api/transcribe` (`extract: true`) call so Gemini returns
 * both the Vietnamese transcript and the structured extraction together. The
 * uploaded audio path is preserved even if the AI call fails so saving can
 * reuse it instead of uploading twice.
 */
export async function analyzeRecording(blob: Blob): Promise<AnalysisResult> {
  let uploadedPath: string | null = null;
  try {
    const { source, audioPath } = await audioSourceFor(blob);
    uploadedPath = audioPath;
    const { text, extracted_data } = await callTranscribeAndExtract(source);
    return { text, extracted_data, audioPath };
  } catch (err: any) {
    console.error('analyzeRecording failed:', err);
    return { error: err.message || t('Lỗi không xác định'), audioPath: uploadedPath };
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
 * Transcribes a single ~5-minute meeting audio segment (transcribe-only, no
 * extraction yet) so 60-90+ minute meetings stay well under Vercel's 60s
 * timeout and Gemini's output token limit.
 */
export async function transcribeAudioChunk(
  blob: Blob,
  opts: { meeting?: boolean } = { meeting: true }
): Promise<{ text: string; audioPath: string | null }> {
  const { source, audioPath } = await audioSourceFor(blob);
  const res = await fetch('/api/transcribe', {
    method: 'POST',
    headers: await authHeaders(),
    body: JSON.stringify({ ...source, extract: false, meeting: opts.meeting ?? true })
  });
  if (!res.ok) throw await apiError(res, '/api/transcribe');
  const data = await res.json();
  return {
    text: String(data.text ?? '').trim(),
    audioPath
  };
}

/**
 * Extracts structured meeting minutes (attendees, key points, decisions,
 * action items, open questions + diary fields) from a stitched long-form
 * meeting transcript (supports up to 90+ minute meetings).
 */
export async function extractMeetingNotes(
  transcription: string,
  opts?: { meetingTitle?: string; durationMinutes?: number }
): Promise<AnalysisResult> {
  try {
    const extracted_data = await callExtract(transcription, {
      mode: 'meeting',
      meetingTitle: opts?.meetingTitle,
      durationMinutes: opts?.durationMinutes
    });
    return { text: transcription, extracted_data };
  } catch (err: any) {
    console.error('extractMeetingNotes failed:', err);
    return { error: err.message || t('Lỗi không xác định') };
  }
}

/**
 * Retry path for an entry that already exists in the database but has no
 * transcript (offline sync, or an earlier API failure). Uses the single-call
 * `/api/transcribe` (`extract: true`) route, which writes back transcription,
 * extracted_data, and entry_flags in one pass.
 */
export async function processAudioWithGemini(entryId: string, source: AudioSource): Promise<AnalysisResult> {
  const accessToken = await getAccessToken();
  try {
    if ('audioBase64' in source) {
      const base64 = stripDataUrl(source.audioBase64);
      if (base64.length > MAX_INLINE_BASE64_CHARS) {
        throw new Error(t('Bản ghi âm quá dài để xử lý. Hãy chia thành các đoạn ngắn hơn.'));
      }
      source = { audioBase64: base64, mimeType: normalizeAudioMime(source.mimeType) || 'audio/mp4' };
    }
    const { text, extracted_data } = await callTranscribeAndExtract(source, { entryId, accessToken });
    return { text, extracted_data };
  } catch (err: any) {
    console.error('processAudioWithGemini failed:', err);
    // Surface the failure on the entry itself instead of leaving it silently blank.
    await supabase.from('diary_entries').update({ status: 'error' }).eq('id', entryId);
    return { error: err.message || t('Lỗi không xác định') };
  }
}
