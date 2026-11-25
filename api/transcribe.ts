import type { VercelRequest, VercelResponse } from '@vercel/node';
import { formatGeminiRouteError, generateWithLimits } from '../src/lib/geminiCall.js';
import {
  AI_DAILY_CALL_LIMIT,
  AI_USER_DAILY_CALL_LIMIT,
  MAX_AUDIO_BASE64_CHARS,
  MAX_AUDIO_BYTES,
  MAX_OUTPUT_TOKENS,
  MAX_USER_AUDIO_BYTES
} from '../src/lib/geminiConfig.js';
import { bumpAiUsage, getUserRole, readAccessToken, requireUser } from '../src/lib/serverSupabase.js';
import { resolveAudioMime } from '../src/lib/audioMime.js';
import {
  buildTranscribeAndExtractPrompt,
  finalizeExtractedData,
  parseJsonObject
} from '../src/lib/diaryExtraction.js';

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return res.status(500).json({ error: 'GEMINI_API_KEY server environment variable not configured' });
  }

  // Auth first: this route spends money, so it is not open to the internet.
  const auth = await requireUser(readAccessToken(req));
  if (!auth) {
    return res.status(401).json({ error: 'Sign-in required', code: 'unauthenticated' });
  }

  const role = await getUserRole(auth.client, auth.userId);
  if (role !== 'admin' && role !== 'user') {
    return res.status(403).json({ error: 'View-only accounts cannot use AI transcription', code: 'forbidden' });
  }

  const { audioBase64, audioPath, mimeType, entryId, extract = false, meeting = false } = req.body || {};

  // Extended meeting recording / chunked transcription is admin-only to protect API credits.
  if (meeting && role !== 'admin') {
    return res.status(403).json({
      error: 'Extended meeting recording is restricted to admins',
      code: 'admin_only'
    });
  }

  const dailyLimit = role === 'admin' ? AI_DAILY_CALL_LIMIT : AI_USER_DAILY_CALL_LIMIT;
  const usage = await bumpAiUsage(auth.client, 'transcribe', dailyLimit);
  if (!usage.allowed) {
    return res.status(429).json({
      error: 'Daily AI limit reached for this account',
      code: 'daily_limit_reached',
      calls: usage.calls,
      limit: dailyLimit
    });
  }

  try {
    const maxAudioBytes = role === 'admin' ? MAX_AUDIO_BYTES : MAX_USER_AUDIO_BYTES;
    let cleanMimeType: string;
    let cleanBase64: string;

    if (audioPath) {
      // Normal path: the browser uploaded the recording to the private
      // diary-assets bucket and sends only its path, so the request stays tiny
      // whatever the recording's length (Vercel rejects bodies over 4.5MB
      // before this handler runs). Fetched AS the signed-in user, under the
      // bucket's own read policy -- this route gains no access they lack.
      if (typeof audioPath !== 'string' || !audioPath.startsWith('voice-memos/') || audioPath.includes('..') || audioPath.length > 300) {
        return res.status(400).json({ error: 'Invalid audioPath', code: 'bad_audio_path' });
      }
      const { data: file, error: dlErr } = await auth.client.storage.from('diary-assets').download(audioPath);
      if (dlErr || !file) {
        return res.status(404).json({ error: `Could not read the uploaded recording: ${dlErr?.message || 'not found'}`, code: 'audio_not_found' });
      }
      if (file.size === 0) {
        return res.status(400).json({ error: 'Uploaded recording is empty', code: 'audio_empty' });
      }
      if (file.size > maxAudioBytes) {
        return res.status(413).json({ error: 'Recording too large to transcribe', code: 'audio_too_large' });
      }
      const audioBuffer = Buffer.from(await file.arrayBuffer());
      cleanMimeType = resolveAudioMime(audioBuffer, file.type, mimeType);
      cleanBase64 = audioBuffer.toString('base64');
    } else {
      // Fallback: small recordings sent inline (when the upload failed).
      if (!audioBase64) {
        return res.status(400).json({ error: 'Missing audioPath or audioBase64 input' });
      }
      if (typeof audioBase64 !== 'string' || audioBase64.length > MAX_AUDIO_BASE64_CHARS) {
        return res.status(413).json({
          error: 'Recording too large to transcribe',
          code: 'audio_too_large'
        });
      }
      const dataUrlMatch = audioBase64.match(/^data:([^;]+);base64,/i);
      cleanBase64 = audioBase64.includes(';base64,') ? audioBase64.split(';base64,')[1] : audioBase64;
      const headerBytes = Buffer.from(cleanBase64.slice(0, 64), 'base64');
      cleanMimeType = resolveAudioMime(headerBytes, dataUrlMatch ? dataUrlMatch[1] : null, mimeType);
    }

    const supabase = auth.client;

    // Single-call mode: transcribe audio AND extract structured diary JSON in
    // one Gemini request instead of two back-to-back calls. Halves free-tier
    // quota consumption and total latency.
    if (extract) {
      const result = await generateWithLimits(
        apiKey,
        [
          {
            inlineData: {
              mimeType: cleanMimeType,
              data: cleanBase64
            }
          },
          { text: buildTranscribeAndExtractPrompt() }
        ],
        {
          maxOutputTokens: MAX_OUTPUT_TOKENS.transcribeAndExtract,
          label: 'transcribe+extract',
          json: true
        }
      );

      let raw: Record<string, any>;
      try {
        raw = parseJsonObject(result.text);
      } catch (e: any) {
        console.error(
          `[transcribe+extract] unparseable model response from ${result.model} after ${result.attempts} attempt(s),` +
            ` ${result.text.length} chars:`,
          e?.message
        );
        return res.status(502).json({
          error: 'AI returned an unreadable response',
          code: 'malformed_ai_response',
          model: result.model,
          durationMs: result.durationMs
        });
      }

      const transcriptionText = String(raw.transcription ?? '').trim();
      const { extractedData, isFlagged, flagReason } = finalizeExtractedData(raw, transcriptionText);

      let existingJobNumber: string | undefined;
      if (entryId && supabase) {
        const { data: existingEntry } = await supabase
          .from('diary_entries')
          .select('extracted_data')
          .eq('id', entryId)
          .maybeSingle();

        existingJobNumber = (existingEntry as any)?.extracted_data?.job_number;

        const mergedExtracted = {
          ...extractedData,
          ...(existingJobNumber ? { job_number: existingJobNumber } : {}),
          is_flagged: isFlagged,
          flag_reason: flagReason
        };

        const { error: updateErr } = await supabase
          .from('diary_entries')
          .update({
            transcription: transcriptionText,
            extracted_data: mergedExtracted
          })
          .eq('id', entryId);

        if (updateErr) {
          console.error('Failed writing transcription+extraction to Supabase:', updateErr);
        }

        const summaryBulletText = extractedData.summary_bullet || transcriptionText.substring(0, 100);
        await supabase.from('entry_flags').insert({
          entry_id: entryId,
          summary_bullet: summaryBulletText,
          is_flagged: isFlagged,
          flag_reason: flagReason
        });
      }

      return res.status(200).json({
        text: transcriptionText,
        extracted_data: {
          ...extractedData,
          ...(existingJobNumber ? { job_number: existingJobNumber } : {}),
          is_flagged: isFlagged,
          flag_reason: flagReason
        },
        confidence_score: 0.95,
        model: result.model,
        mimeType: cleanMimeType,
        attempts: result.attempts,
        durationMs: result.durationMs
      });
    }

    // Transcribe-only path: used by 5-minute rolling meeting chunks (meeting=true)
    // and legacy transcribe-only callers.
    const isMeetingChunk = Boolean(req.body?.meeting);
    const transcribePrompt = isMeetingChunk
      ? `Bạn là thư ký cuộc họp công trình xây dựng (construction meeting transcriber).
Hãy nghe đoạn ghi âm cuộc họp này và chép nguyên văn (verbatim) toàn bộ lời nói bằng ĐÚNG NGÔN NGỮ GỐC mà người nói sử dụng.
TUYỆT ĐỐI KHÔNG DỊCH (DO NOT TRANSLATE): tiếng Anh giữ nguyên tiếng Anh, tiếng Việt giữ nguyên tiếng Việt, pha trộn nhiều ngôn ngữ thì giữ nguyên.
Xuống dòng khi đổi người nói (nếu nghe rõ tên người nói thì ghi ngắn gọn đầu dòng, nếu không rõ thì chỉ xuống dòng). Giữ nguyên mọi số liệu, ngày tháng, tên vật tư, tên nhà thầu.
Nếu đoạn ghi âm hoàn toàn im lặng hoặc chỉ có tiếng ồn nền không có lời nói, chỉ trả về chuỗi rỗng. Không thêm lời bình luận hay mở đầu.`
      : `Bạn là trợ lý ghi nhận nhật ký công trình xây dựng (construction site assistant).
Hãy nghe đoạn âm thanh này và chép nguyên văn (verbatim) thành văn bản bằng ĐÚNG NGÔN NGỮ GỐC người nói sử dụng.
TUYỆT ĐỐI KHÔNG DỊCH (DO NOT TRANSLATE): tiếng Anh giữ nguyên tiếng Anh, tiếng Việt giữ nguyên tiếng Việt, nói pha trộn thì giữ nguyên.
Không thêm nhận xét, chỉ trả về đúng văn bản ghi âm.`;

    const result = await generateWithLimits(
      apiKey,
      [
        {
          inlineData: {
            mimeType: cleanMimeType,
            data: cleanBase64
          }
        },
        {
          text: transcribePrompt
        }
      ],
      { maxOutputTokens: MAX_OUTPUT_TOKENS.transcribe, label: isMeetingChunk ? 'transcribe-chunk' : 'transcribe' }
    );

    let transcriptionText = result.text.trim();
    // Clean up code blocks if present
    transcriptionText = transcriptionText.replace(/^```[a-z]*\n?/i, '').replace(/\n?```$/i, '').trim();

    // Update the entry directly if entryId was provided. This runs AS the
    // signed-in user: RLS is no longer USING(true), so an anonymous
    // server-side write to diary_entries is rejected outright.
    if (entryId && supabase) {
      const { error: updateErr } = await supabase
        .from('diary_entries')
        .update({
          transcription: transcriptionText
        })
        .eq('id', entryId);

      if (updateErr) {
        console.error('Failed writing transcription to Supabase:', updateErr);
      }
    }

    return res.status(200).json({
      text: transcriptionText,
      confidence_score: 0.95,
      model: result.model,
      mimeType: cleanMimeType,
      attempts: result.attempts,
      durationMs: result.durationMs
    });
  } catch (error: any) {
    console.error('Transcribe API error:', error);
    const formatted = formatGeminiRouteError(error, 'Transcription failed');
    return res.status(formatted.status).json(formatted.body);
  }
}
