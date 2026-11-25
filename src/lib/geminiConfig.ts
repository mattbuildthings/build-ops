// Single source of truth for which Gemini model the server-side API routes call.
//
// RULE: always use one of Google's `-latest` aliases here, never a dated /
// versioned snapshot (e.g. `gemini-1.5-flash`, `gemini-2.0-flash-001`).
// Google periodically sunsets dated snapshots -- that exact mistake took down
// /api/transcribe, /api/extract, and /api/generate-digest in production on
// 2026-08-12 when `gemini-1.5-flash` started returning 404s. `-latest`
// aliases are maintained by Google to keep resolving to their current stable
// model, so this file should not need to change just because Google ships a
// new version.
//
// NOTE: importing this from an api/*.ts route requires the explicit `.js`
// extension -- `from '../src/lib/geminiConfig.js'`, not `'...geminiConfig'`.
// package.json has "type": "module", so Vercel's Node runtime resolves
// api/*.ts relative imports with Node's native ESM loader, not a bundler.
// Native ESM requires explicit file extensions on relative imports; without
// one, Node throws ERR_MODULE_NOT_FOUND at module-load time (before the
// handler runs), which surfaces as a bare FUNCTION_INVOCATION_FAILED with no
// useful stack trace. This built and typechecked fine locally both times
// (`tsc`/`vite build` don't enforce Node's ESM extension rules) and only
// failed at actual runtime -- confirmed via a real preview deployment, not
// local build success. If you add another relative import to an api/*.ts
// file, give it a `.js` extension and verify on a preview deployment (push
// to a non-main branch) before merging to main.
//
// If this ever needs to change, change it here only -- do not hardcode a
// model string inline in an api/*.ts route again.
//
// ---------------------------------------------------------------------------
// Overridable by the GEMINI_MODEL environment variable.
//
// The default stays the `-latest` alias for exactly the reasons above: Google
// repoints it as models come and go, so a deployment does not break when a
// dated snapshot is sunset. Leaving the var unset is the safe configuration
// and is still the recommended one.
//
// The env var exists so a specific model can be adopted without a code change
// and -- the part that matters -- backed out the same way. Reverting a bad
// model becomes a dashboard edit that applies on redeploy, instead of a
// commit, review and deploy carried out while production returns 404s. That
// turnaround is what the 2026-08-12 incident actually cost.
//
// Rules for setting it:
//   1. Never guess the string. Confirm the id against the live API with your
//      own key first (scripts/list-gemini-models.sh). A wrong id fails at CALL
//      time with a 404, not at build time -- `tsc` and `vercel build` both
//      pass happily with a model that does not exist.
//   2. Verify on a preview deployment before main (AGENTS.md #3).
//   3. Pinning a specific model means you now own watching its retirement
//      date. The alias was doing that for you.
//
// Confirmed against this project's key on 2026-11-17: `gemini-4-hydrogen` is
// listed and answers a real generateContent call (also `gemini-4-argon`,
// `gemini-4-carbon`). Worth knowing: `gemini-1.5-flash`, `gemini-1.5-pro` and
// `gemini-2.0-flash` are now absent from the API entirely -- the oldest still
// served is `gemini-2.5-*`.
// ---------------------------------------------------------------------------
export const GEMINI_MODEL = process.env.GEMINI_MODEL?.trim() || 'gemini-flash-latest';

/**
 * Model the SECOND attempt goes to when the first fails with a retryable
 * error (timeout, 429, 5xx). Set GEMINI_FALLBACK_MODEL to change it; set it
 * to the same id as GEMINI_MODEL to disable the switch.
 *
 * Why: on 2026-11-20 every call to the pinned `gemini-4-hydrogen` (announced
 * eight days earlier) failed in a live end-to-end test -- transcription timed
 * out on both attempts, extraction got `503 This model is currently
 * experiencing high demand`. The retry asked the same overloaded model again,
 * so a spike on one model took out the whole AI layer. Retrying on a
 * different model turns that into a slower success.
 *
 * Defaults to the `gemini-flash-latest` alias -- the default this file used
 * before a model was pinned, and the one AGENTS.md #1 recommends, because
 * Google keeps it pointed at a served model.
 */
export const GEMINI_FALLBACK_MODEL = process.env.GEMINI_FALLBACK_MODEL?.trim() || 'gemini-flash-latest';

// ---------------------------------------------------------------------------
// Cost and latency bounds.
//
// These live here for the same reason GEMINI_MODEL does: all three routes need
// them, and the last time a per-route value was inlined in three places, two of
// them got missed when the third was changed.
//
// Context (measured against production on 2026-09-16): the free tier returns
// `503 high demand` under load, and a single /api/extract call was observed
// running 181 seconds before failing. @google/generative-ai applies NO default
// timeout and has NO retry logic -- it only wires up an AbortController when
// `timeout` is passed in RequestOptions -- so nothing was bounding that call.
// ---------------------------------------------------------------------------

/**
 * Hard per-request timeout handed to the SDK's RequestOptions.
 *
 * Raised from 25s to 60s for the free (non-pay-as-you-go) Gemini API tier,
 * where audio transcription calls routinely take 30-55s. Inside Vercel's 60s
 * `maxDuration` (vercel.json), geminiCall.ts also enforces
 * GEMINI_FUNCTION_BUDGET_MS (57s) so a hung call aborts cleanly and returns a
 * structured JSON diagnostic error instead of a bare Vercel 504 HTML page.
 *
 * Overridable via GEMINI_TIMEOUT_MS if needed.
 */
export const GEMINI_TIMEOUT_MS = Number(process.env.GEMINI_TIMEOUT_MS) || 60_000;

/**
 * Total wall-clock budget for generateWithLimits inside Vercel's 60s function
 * maxDuration. Leaving ~3s of headroom lets the handler catch an abort and
 * return JSON (with the model id and timing) before Vercel terminates it.
 */
export const GEMINI_FUNCTION_BUDGET_MS = 57_000;

/** Attempts per call, total (not additional retries). Only retried on a
 *  retryable status -- see isRetryableGeminiError. Keep this small: each
 *  attempt is a billable call and the caller is a person on a phone. */
export const GEMINI_MAX_ATTEMPTS = 2;

/** Backoff before the second attempt. */
export const GEMINI_RETRY_DELAY_MS = 1_500;

/**
 * Output token ceilings. Output is priced ~8x input on the Flash tier, so this
 * is the cost lever that matters. Sized from observed real responses with
 * headroom: extraction JSON ran ~500 tokens, a transcript ~400, a digest ~600.
 */
export const MAX_OUTPUT_TOKENS = {
  transcribe: 4_096,
  extract: 2_048,
  // Single-call audio -> transcript + structured extraction JSON. Gives plenty
  // of room for multi-minute memos plus all extracted arrays without truncating.
  transcribeAndExtract: 4_096,
  // Long-form meeting summary (attendees, key points, decisions, action items,
  // open questions + diary fields) for 60-90 minute meetings.
  meetingNotes: 4_096,
  digest: 2_048,
  // Invoice OCR returns one flat expense object -- far smaller than a site-log
  // extraction. Measured against the sample receipts at ~250 tokens.
  ocr: 1_024
} as const;

/**
 * Upper bound on transcript text accepted by /api/extract. Nothing previously
 * bounded this, so a pathological client could send an arbitrarily large body
 * and bill it to the project. ~12k characters is far longer than any real
 * spoken site log (the live ones run 200-400 characters).
 */
export const MAX_TRANSCRIPT_CHARS = 12_000;

/**
 * Upper bound for 60-90+ minute meeting transcripts sent to /api/extract with
 * `mode: 'meeting'`. 90 minutes of fast continuous speech is ~18k-22k words
 * (~110k-140k chars), well within Gemini Flash's 1M-token context window.
 */
export const MAX_MEETING_TRANSCRIPT_CHARS = 180_000;

/**
 * Ceiling on INLINE audio accepted by /api/transcribe, in base64 characters.
 *
 * Bounded by Vercel, not by us: a serverless function's request body is capped
 * at 4.5MB, and anything larger is rejected at the edge with a bare
 * `413 FUNCTION_PAYLOAD_TOO_LARGE` HTML page -- the handler never runs, nothing
 * is logged, and the browser gets no JSON error. This used to be 8_000_000,
 * which promised a limit the platform never honoured; a few minutes of phone
 * audio silently failed. 3.5M chars leaves headroom for the JSON envelope.
 *
 * The normal path no longer sends audio inline at all: the browser uploads the
 * recording to storage and sends its path (MAX_AUDIO_BYTES below). Inline is
 * only the fallback for when that upload fails.
 */
export const MAX_AUDIO_BASE64_CHARS = 3_500_000;

/**
 * Ceiling on a STORED recording /api/transcribe will fetch and send to Gemini,
 * in bytes. Gemini's inline request limit is 20MB; 15MB leaves room for the
 * base64 growth. At the 32kbps the recorder now asks for, that is roughly an
 * hour of speech -- the cap exists to bound cost, not to bite a real memo.
 */
export const MAX_AUDIO_BYTES = 15 * 1024 * 1024;

/**
 * Tighter audio ceiling for regular (non-admin) users: 5MB (~20 min at 32kbps,
 * though the UI auto-stops regular site logs at 5 min). Prevents a foreman's
 * pocket recording from burning paid API credits.
 */
export const MAX_USER_AUDIO_BYTES = 5 * 1024 * 1024;

/**
 * Ceiling on the inline image accepted by /api/ocr, in base64 characters.
 *
 * ~14M base64 characters is ~10MB of image bytes, which is Gemini's inline
 * data limit. The predecessor route bounded this at nothing, so a caller could
 * post an arbitrarily large body and bill the processing to the project key.
 *
 * Note this is a backstop, not a cost control. A modern phone photo is 3-12MP,
 * and the model charges by visual tokens rather than bytes, so the thing that
 * actually governs OCR cost is the image's DIMENSIONS -- which the client
 * should cap before upload. That client-side resize is still an open decision
 * (Expense-Tracking's CLAUDE.md rule 3 says "always pass uncompressed raw
 * base64 for maximum OCR accuracy", written before the model downscaled
 * oversized images server-side anyway).
 */
export const MAX_IMAGE_BASE64_CHARS = 14_000_000;

/** Per-admin, per-route, per-day call ceiling (enforced in Supabase). */
export const AI_DAILY_CALL_LIMIT = Number(process.env.AI_DAILY_CALL_LIMIT) || 200;

/**
 * Tighter per-user (non-admin), per-route, per-day call ceiling.
 * 30 calls/route/day is plenty for a busy site foreman (30 logs + 30 receipts)
 * while capping daily Gemini Flash spend to pennies per user. Overridable via
 * the AI_USER_DAILY_CALL_LIMIT env var on Vercel without a deploy.
 */
export const AI_USER_DAILY_CALL_LIMIT = Number(process.env.AI_USER_DAILY_CALL_LIMIT) || 30;

/** Retry only on transport/capacity failures, never on a 4xx we caused. */
export function isRetryableGeminiError(err: unknown): boolean {
  const message = String((err as any)?.message || err || '');
  return (
    /\b(429|500|502|503|504)\b/.test(message) ||
    /RESOURCE_EXHAUSTED|quota|overloaded|high demand|timeout|aborted|AbortError|ECONNRESET|fetch failed/i.test(message)
  );
}

/**
 * Detects a retired/unknown model id (404). Retrying the SAME model would
 * waste a call, but switching to a distinct GEMINI_FALLBACK_MODEL can recover
 * automatically when GEMINI_MODEL was pinned to a sunset snapshot.
 */
export function isModelNotFoundError(err: unknown): boolean {
  const message = String((err as any)?.message || err || '');
  return /\b404\b/.test(message) || /not found|is not supported for generateContent/i.test(message);
}
