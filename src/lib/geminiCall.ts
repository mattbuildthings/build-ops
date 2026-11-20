import { GoogleGenerativeAI, Part } from '@google/generative-ai';
import {
  GEMINI_MAX_ATTEMPTS,
  GEMINI_MODEL,
  GEMINI_FALLBACK_MODEL,
  GEMINI_RETRY_DELAY_MS,
  GEMINI_TIMEOUT_MS,
  isRetryableGeminiError
} from './geminiConfig.js';

/**
 * The one place an api/*.ts route talks to Gemini.
 *
 * Everything that has to hold for every call -- the model name, a hard request
 * timeout, an output-token ceiling, and a bounded retry -- lives here so it
 * cannot drift between the three routes. AGENTS.md #1 records what happened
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

export interface GeminiCallResult {
  text: string;
  attempts: number;
  durationMs: number;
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
     * Not for /api/transcribe, which legitimately returns plain text.
     */
    json?: boolean;
  }
): Promise<GeminiCallResult> {
  const genAI = new GoogleGenerativeAI(apiKey);

  // Attempt 1 uses GEMINI_MODEL; a retryable failure sends attempt 2 to
  // GEMINI_FALLBACK_MODEL (when it differs), so one overloaded model does not
  // fail the call. See geminiConfig.ts for the incident behind this.
  const modelFor = (attempt: number) => {
    const id = attempt > 1 && GEMINI_FALLBACK_MODEL !== GEMINI_MODEL ? GEMINI_FALLBACK_MODEL : GEMINI_MODEL;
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
        { timeout: GEMINI_TIMEOUT_MS }
      )
    };
  };

  const startedAt = Date.now();
  let lastError: unknown;

  for (let attempt = 1; attempt <= GEMINI_MAX_ATTEMPTS; attempt++) {
    const { id, model } = modelFor(attempt);
    try {
      const result = await model.generateContent(parts);
      if (attempt > 1) console.warn(`[gemini:${options.label}] succeeded on attempt ${attempt} with ${id}`);
      return {
        text: result.response.text(),
        attempts: attempt,
        durationMs: Date.now() - startedAt
      };
    } catch (err) {
      lastError = err;

      // A 4xx we caused (bad request, bad key, unsupported mime type) will fail
      // identically on a second attempt -- retrying it just doubles the bill.
      const retryable = isRetryableGeminiError(err);
      console.warn(
        `[gemini:${options.label}] attempt ${attempt}/${GEMINI_MAX_ATTEMPTS} with ${id} failed` +
          ` after ${Date.now() - startedAt}ms (retryable=${retryable}):`,
        (err as any)?.message || err
      );

      if (!retryable || attempt === GEMINI_MAX_ATTEMPTS) break;
      await sleep(GEMINI_RETRY_DELAY_MS);
    }
  }

  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}
