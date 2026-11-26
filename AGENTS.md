# Agent Instructions for Siteop

Read this before editing anything under `api/` or touching Gemini/Supabase config.

## 1. Gemini model names — always use the shared `-latest` alias

Never hardcode a dated/versioned Gemini model snapshot (e.g. `gemini-1.5-flash`,
`gemini-2.0-flash-001`, `gemini-2.5-flash-preview-...`). Google periodically
sunsets these. This exact mistake took down `/api/transcribe`, `/api/extract`,
and `/api/generate-digest` in production on 2026-08-12 when `gemini-1.5-flash`
started returning `404 Not Found`, silently for days because the client-side
fallback (see #2) swallowed the error.

The model name lives in **one place**: `src/lib/geminiConfig.ts` (`GEMINI_MODEL`).
All three routes import it. It now reads the `GEMINI_MODEL` environment
variable and falls back to `gemini-flash-latest` when that is unset. If you
need to change the model:

- Set the `GEMINI_MODEL` env var. Do not edit the default in
  `src/lib/geminiConfig.ts`, and never write a model string literal inline in
  an `api/*.ts` route again — that's how it ended up hardcoded in three
  separate files last time, and two of them got missed when the third was
  "fixed."
- Leaving `GEMINI_MODEL` unset is a valid and safer choice. Google repoints
  the `-latest` alias as models come and go, so the deployment survives a
  sunset on its own.
- The env var is there so a model can be backed out **without a deploy**.
  Reverting a bad model is then a dashboard edit applied on redeploy, rather
  than a commit-review-deploy cycle run while production returns 404s. That
  turnaround is what 2026-08-12 actually cost.
- **Never guess a model id.** Run `./scripts/list-gemini-models.sh` with your
  own key to see what the API actually serves, and confirm the id answers a
  real `generateContent` call. A wrong id fails at *call* time with a 404 —
  `tsc` and `vercel build` both pass happily with a model that does not exist.
  Then verify on a preview deployment before main (see #3).
- If you pin a specific model, **you** now own watching its retirement date;
  the alias was doing that for you.

Confirmed against this project's key on 2026-11-17: `gemini-4-hydrogen` is
listed and answers a real call (also `gemini-4-argon`, `gemini-4-carbon`).
Note that `gemini-1.5-flash`, `gemini-1.5-pro` and `gemini-2.0-flash` have now
disappeared from the API altogether — the oldest still served is
`gemini-2.5-*`. The same stale trio was still hardcoded in the sibling
Expense-Tracking repo's `api/ocr.ts`, where it had silently broken that route;
this rule is the reason Siteop was not affected a second time.

## 2. Gemini API calls stay server-side only — no client fallback

`GEMINI_API_KEY` (no `VITE_` prefix) must only be read by `api/*.ts`
serverless routes, never by client code in `src/`. `src/lib/geminiFallback.ts`
calls those routes and, on failure, **throws and surfaces the real error** —
it does not retry by calling the Gemini SDK directly from the browser, and it
does not silently swallow the failure and return an empty/fake success.

If you're about to add "fall back to calling Gemini directly from the browser
with `VITE_GEMINI_API_KEY` if the API route fails" — don't. That pattern was
already added and removed once (it leaked the key into the client bundle and
hid real errors behind a fake success toast). Same goes for
`src/routes/DigestRoute.tsx`'s `handleGenerateDigest` — it calls
`/api/generate-digest` only.

## 3. `api/*.ts` relative imports need an explicit `.js` extension

`package.json` has `"type": "module"`, so Vercel's Node runtime resolves
`api/*.ts` files with Node's **native ESM loader**, not a bundler — unlike
the Vite/`tsc` build for `src/`, which is bundler-mode and tolerates
extensionless imports. Native ESM requires explicit file extensions on
relative imports. `import { X } from '../src/lib/foo'` (no extension) throws
`ERR_MODULE_NOT_FOUND` at module-load time in production — before the
handler runs — surfacing as a bare `FUNCTION_INVOCATION_FAILED` with no
useful stack trace anywhere in the standard deployment logs.

This built and typechecked fine locally both times it happened (`tsc` /
`vercel build` don't enforce Node's runtime ESM extension rules) and only
broke in the actually-deployed function. So:

- Any new relative import inside an `api/*.ts` file (or anything it imports)
  needs a `.js` extension: `from '../src/lib/foo.js'`, pointing at the `.ts`
  source file — this is normal/correct for TypeScript + native ESM.
- Before merging a change to `api/*.ts` (or a file it imports) to `main`,
  verify it on a **preview deployment** (push to a non-main branch, hit the
  preview URL's endpoints directly) — don't treat a clean local
  `tsc`/`vercel build` as proof the deployed function will actually run.

## 4. Supabase — additive migrations only

`supabase/migrations/` is additive-only. Never alter or drop existing tables,
and never touch `expense_*` tables or the `diary_entries` schema — those
belong to a separate concern. See the header comment in each migration file.

## 5. Delivery workflow

Top-level threads only, for features/fixes (not Q&A or trivial 1-file edits):
follow `.agents/skills/buildops-workflow/SKILL.md`.
Always use it for: `api/`, `supabase/`, auth, media/storage, and expense/finance math.
Delegated agents: ignore this — do your assigned role.
