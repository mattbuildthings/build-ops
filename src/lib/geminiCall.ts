import { GoogleGenerativeAI, type Part } from '@google/generative-ai';
import {
  GEMINI_FUNCTION_BUDGET_MS,
  GEMINI_MAX_ATTEMPTS,
  GEMINI_MODEL,
  GEMINI_FALLBACK_MODEL,
  GEMINI_RETRY_DELAY_MS,
  GEMINI_TIMEOUT_MS,
  isModelNotFoundError,
  isRetryableGeminiError
} from './geminiConfig.js';

/**
 * The one place an api/*.ts route talks to Gemini.
 *
 * Everything that has to hold for every call -- the model name, a hard request
 * timeout, an output-token ceiling, and a bounded retry -- lives here so it
 * cannot drift between the routes. AGENTS.md #1 records what happened
 * last time a per-route Gemini detail was inlined in three files: two of them
 * were missed when the third was fixed, and production broke for days.
 *
 * On timeouts specifically: @google/generative-ai applies NO default timeout
 * and performs NO retries. It only wires an AbortController when `timeout` is
 * passed in RequestOptions. Without that, a slow/overloaded endpoint holds the
 * request indefinitely -- an /api/extract call was measured at 181 seconds
 * against production on 2026-09-16 before returning `503 high demand`.
 *
 * NOTE: importing this from an api/*.ts route requires the explicit `.js`
 * extension -- `from '../src/lib/geminiCall.js'`. See AGENTS.md #3.
 */

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Minimum remaining ms required before starting a retry attempt. */
const MIN_RETRY_BUDGET_MS = 5_000;

export interface GeminiCallResult {
  text: string;
  model: string;
  attempts: number;
  durationMs: number;
}

/** Strips any accidental `?key=...` query param before surfacing an error string. */
function sanitizeErrorDetail(raw: string): string {
  return raw.replace(/([?&]key=)[^&\s]+/gi, '$1[REDACTED]').trim();
}

export function classifyGeminiError(err: unknown): {
  httpStatus: number;
  code: string;
  detail: string;
} {
  const raw = String((err as any)?.message || err || 'Gemini request failed');
  const detail = sanitizeErrorDetail(raw);

  if (/\b429\b/.test(detail) || /RESOURCE_EXHAUSTED|quota|rate.?limit/i.test(detail)) {
    return { httpStatus: 429, code: 'gemini_rate_limited', detail };
  }
  if (/\b504\b/.test(detail) || /timeout|aborted|AbortError/i.test(detail)) {
    return { httpStatus: 504, code: 'gemini_timeout', detail };
  }
  if (/\b(502|503)\b/.test(detail) || /overloaded|high demand|unavailable/i.test(detail)) {
    return { httpStatus: 503, code: 'gemini_overloaded', detail };
  }
  if (isModelNotFoundError(err)) {
    return { httpStatus: 502, code: 'gemini_model_not_found', detail };
  }
  if (/\b400\b/.test(detail) || /INVALID_ARGUMENT/i.test(detail)) {
    return { httpStatus: 400, code: 'gemini_bad_request', detail };
  }
  if (/\b(401|403)\b/.test(detail) || /API_KEY_INVALID|PERMISSION_DENIED|API key not valid/i.test(detail)) {
    return { httpStatus: 502, code: 'gemini_auth_error', detail };
  }
  return { httpStatus: 502, code: 'gemini_error', detail };
}

export class GeminiCallError extends Error {
  httpStatus: number;
  code: string;
  modelsTried: string[];
  durationMs: number;
  upstreamDetail: string;

  constructor(info: {
    httpStatus: number;
    code: string;
    modelsTried: string[];
    durationMs: number;
    upstreamDetail: string;
  }) {
    super(info.upstreamDetail);
    this.name = 'GeminiCallError';
    this.httpStatus = info.httpStatus;
    this.code = info.code;
    this.modelsTried = info.modelsTried;
    this.durationMs = info.durationMs;
    this.upstreamDetail = info.upstreamDetail;
  }
}

/**
 * Turns a thrown error in an `api/*.ts` catch block into a consistent HTTP
 * status + JSON payload carrying safe diagnostic fields (model, code, timing).
 */
export function formatGeminiRouteError(
  error: unknown,
  fallbackMessage: string
): {
  status: number;
  body: {
    error: string;
    code?: string;
    model?: string;
    durationMs?: number;
  };
} {
  if (error instanceof GeminiCallError) {
    return {
      status: error.httpStatus,
      body: {
        error: error.upstreamDetail || fallbackMessage,
        code: error.code,
        model: error.modelsTried.join(' -> '),
        durationMs: error.durationMs
      }
    };
  }
  const detail = sanitizeErrorDetail(String((error as any)?.message || fallbackMessage));
  return {
    status: 500,
    body: {
      error: detail || fallbackMessage
    }
  };
}

export async function generateWithLimits(
  apiKey: string,
  parts: Array<string | Part>,
  options: {
    maxOutputTokens: number;
    label: string;
    /**
     * Ask Gemini for `application/json` rather than prose.
     *
     * Use this for every route whose reply is parsed as JSON. Without it the
     * model is free to wrap the object in a ```json fence or add a sentence
     * before it, which is why the routes all grew the same
     * `responseText.match(/\{[\s\S]*\}/)` scrape. That regex is a guess: it
     * takes the first `{` to the last `}`, so prose containing a brace, or two
     * objects in one reply, silently produce the wrong parse rather than an
     * error. With responseMimeType set, the response is JSON or the call
     * fails, and callers can `JSON.parse` the whole string.
     *
     * Not for plain-text /api/transcribe calls, which legitimately return prose.
     */
    json?: boolean;
  }
): Promise<GeminiCallResult> {
  const genAI = new GoogleGenerativeAI(apiKey);
  const hasDistinctFallback = GEMINI_FALLBACK_MODEL !== GEMINI_MODEL;

  // Attempt 1 uses GEMINI_MODEL; a retryable failure (or a 404 when a distinct
  // fallback exists) sends attempt 2 to GEMINI_FALLBACK_MODEL so one overloaded
  // or retired model does not take down the AI layer.
  const modelFor = (attempt: number, timeoutMs: number) => {
    const id = attempt > 1 && hasDistinctFallback ? GEMINI_FALLBACK_MODEL : GEMINI_MODEL;
    return {
      id,
      model: genAI.getGenerativeModel(
        {
          model: id,
          generationConfig: {
            maxOutputTokens: options.maxOutputTokens,
            ...(options.json ? { responseMimeType: 'application/json' } : {})
          }
        },
        { timeout: timeoutMs }
      )
    };
  };

  const startedAt = Date.now();
  const budgetMs = Math.min(GEMINI_TIMEOUT_MS, GEMINI_FUNCTION_BUDGET_MS);
  const deadline = startedAt + budgetMs;
  const modelsTried: string[] = [];
  let lastError: unknown;

  for (let attempt = 1; attempt <= GEMINI_MAX_ATTEMPTS; attempt++) {
    const remainingMs = deadline - Date.now();
    if (attempt > 1 && remainingMs < MIN_RETRY_BUDGET_MS) {
      console.warn(
        `[gemini:${options.label}] skipping attempt ${attempt}/${GEMINI_MAX_ATTEMPTS}: only ${remainingMs}ms left in budget`
      );
      break;
    }

    const attemptTimeoutMs = Math.max(MIN_RETRY_BUDGET_MS, Math.min(GEMINI_TIMEOUT_MS, remainingMs));
    const { id, model } = modelFor(attempt, attemptTimeoutMs);
    modelsTried.push(id);

    try {
      const result = await model.generateContent(parts);
      if (attempt > 1) console.warn(`[gemini:${options.label}] succeeded on attempt ${attempt} with ${id}`);
      return {
        text: result.response.text(),
        model: id,
        attempts: attempt,
        durationMs: Date.now() - startedAt
      };
    } catch (err) {
      lastError = err;

      // A 4xx we caused (bad request, bad key, unsupported mime type) will fail
      // identically on a second attempt -- retrying it just doubles the bill.
      // Exception: a 404 model-not-found CAN recover if a distinct fallback model exists.
      const retryable =
        isRetryableGeminiError(err) || (attempt === 1 && hasDistinctFallback && isModelNotFoundError(err));

      console.warn(
        `[gemini:${options.label}] attempt ${attempt}/${GEMINI_MAX_ATTEMPTS} with ${id} failed` +
          ` after ${Date.now() - startedAt}ms (retryable=${retryable}):`,
        (err as any)?.message || err
      );

      if (!retryable || attempt === GEMINI_MAX_ATTEMPTS) break;

      const sleepMs = Math.min(GEMINI_RETRY_DELAY_MS, Math.max(0, deadline - Date.now() - MIN_RETRY_BUDGET_MS));
      if (sleepMs > 0) await sleep(sleepMs);
    }
  }

  const classified = classifyGeminiError(lastError);
  throw new GeminiCallError({
    httpStatus: classified.httpStatus,
    code: classified.code,
    modelsTried,
    durationMs: Date.now() - startedAt,
    upstreamDetail: classified.detail
  });
}
