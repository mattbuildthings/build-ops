import type { VercelRequest, VercelResponse } from '@vercel/node';
import { formatGeminiRouteError, generateWithLimits } from '../src/lib/geminiCall.js';
import {
  AI_DAILY_CALL_LIMIT,
  AI_USER_DAILY_CALL_LIMIT,
  MAX_MEETING_TRANSCRIPT_CHARS,
  MAX_OUTPUT_TOKENS,
  MAX_TRANSCRIPT_CHARS
} from '../src/lib/geminiConfig.js';
import { bumpAiUsage, getUserRole, readAccessToken, requireUser } from '../src/lib/serverSupabase.js';
import {
  buildExtractionPrompt,
  buildMeetingExtractionPrompt,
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
    return res.status(403).json({ error: 'View-only accounts cannot use AI extraction', code: 'forbidden' });
  }

  const { transcription, entryId, mode = 'diary', meetingTitle, durationMinutes } = req.body || {};
  const isMeeting = mode === 'meeting';

  if (isMeeting && role !== 'admin') {
    return res.status(403).json({
      error: 'Extended meeting note extraction is restricted to admins',
      code: 'admin_only'
    });
  }

  const dailyLimit = role === 'admin' ? AI_DAILY_CALL_LIMIT : AI_USER_DAILY_CALL_LIMIT;
  const usage = await bumpAiUsage(auth.client, 'extract', dailyLimit);
  if (!usage.allowed) {
    return res.status(429).json({
      error: 'Daily AI limit reached for this account',
      code: 'daily_limit_reached',
      calls: usage.calls,
      limit: dailyLimit
    });
  }

  try {
    const maxChars = isMeeting ? MAX_MEETING_TRANSCRIPT_CHARS : MAX_TRANSCRIPT_CHARS;

    if (!transcription) {
      return res.status(400).json({ error: 'Missing transcription input' });
    }

    if (typeof transcription !== 'string' || transcription.length > maxChars) {
      return res.status(413).json({
        error: `Transcript too long (max ${maxChars} characters)`,
        code: 'transcript_too_long'
      });
    }

    const prompt = isMeeting
      ? buildMeetingExtractionPrompt(transcription, {
          meetingTitle: typeof meetingTitle === 'string' ? meetingTitle : undefined,
          durationMinutes: typeof durationMinutes === 'number' ? durationMinutes : undefined
        })
      : buildExtractionPrompt(transcription);

    const result = await generateWithLimits(apiKey, [prompt], {
      maxOutputTokens: isMeeting ? MAX_OUTPUT_TOKENS.meetingNotes : MAX_OUTPUT_TOKENS.extract,
      label: isMeeting ? 'extract-meeting' : 'extract',
      json: true
    });
    const responseText = result.text;

    // Parse failures must NOT fall through to an empty-but-successful response.
    let rawExtracted: Record<string, any>;
    try {
      rawExtracted = parseJsonObject(responseText);
    } catch (e: any) {
      console.error(
        `[extract] unparseable model response from ${result.model} after ${result.attempts} attempt(s),` +
          ` ${responseText.length} chars:`,
        e?.message
      );
      return res.status(502).json({
        error: 'AI returned an unreadable response',
        code: 'malformed_ai_response',
        model: result.model,
        durationMs: result.durationMs
      });
    }

    const { extractedData, isFlagged: finalIsFlagged, flagReason: finalFlagReason } =
      finalizeExtractedData(rawExtracted, transcription);

    let existingJobNumber: string | undefined;

    const supabase = auth.client;

    if (entryId && supabase) {
      // Fetch existing entry to preserve job_number
      const { data: existingEntry } = await supabase
        .from('diary_entries')
        .select('extracted_data')
        .eq('id', entryId)
        .maybeSingle();

      existingJobNumber = (existingEntry as any)?.extracted_data?.job_number;

      const mergedExtracted = {
        ...extractedData,
        ...(existingJobNumber ? { job_number: existingJobNumber } : {})
      };

      // Update extracted_data on diary_entries
      await supabase
        .from('diary_entries')
        .update({
          extracted_data: mergedExtracted
        })
        .eq('id', entryId);

      // Write one row to entry_flags table
      const summaryBulletText = extractedData.summary_bullet || transcription.substring(0, 100);

      await supabase.from('entry_flags').insert({
        entry_id: entryId,
        summary_bullet: summaryBulletText,
        is_flagged: finalIsFlagged,
        flag_reason: finalFlagReason
      });
    }

    return res.status(200).json({
      ...extractedData,
      ...(existingJobNumber ? { job_number: existingJobNumber } : {}),
      is_flagged: finalIsFlagged,
      flag_reason: finalFlagReason
    });
  } catch (error: any) {
    console.error('Extract API error:', error);
    const formatted = formatGeminiRouteError(error, 'Extraction failed');
    return res.status(formatted.status).json(formatted.body);
  }
}
