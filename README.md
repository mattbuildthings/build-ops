# Build Ops

One mobile PWA for Vietnamese construction sites: voice site diaries and
invoice OCR in a single app.

Replaces two separate apps — [siteop](https://github.com/mattbuildthings/Siteop)
(voice/photo daily logs) and
[Expense-Tracking](https://github.com/mattbuildthings/Expense-Tracking)
(invoice OCR, BVA budgeting, cash flow, vendors). Both stay live and read-only
during the parallel run; neither is deleted.

Vietnamese is the default language; English is available via a toggle.

---

## Cold start on a new machine

Four commands. This project is worked on from both a MacBook Air and a Windows
PC, so everything needed to pick it up lives in the repo.

```bash
git clone https://github.com/mattbuildthings/build-ops.git
```

```bash
cd build-ops && nvm use
```

```bash
npm ci
```

```bash
npx vercel env pull .env.local && npm run dev
```

Then open http://localhost:5173.

**Use `npm ci`, not `npm install`.** `ci` installs exactly what the lockfile
says and will not rewrite it. `install` can quietly re-resolve dependencies and
produce lockfile churn that shows up as a spurious diff on the other machine.

### Two things that are not in git

Per machine, once:

| | Command |
|---|---|
| Secrets | `npx vercel env pull .env.local` |
| GitHub auth | `gh auth login` (or add an SSH key) |

`.env.local` is gitignored and deliberately never synced. `.env.example` is
committed and lists every variable that should exist.

---

## Switching between machines

On the machine you are leaving:

```bash
git push
```

On the machine you arrive at:

```bash
git pull && npm ci
```

That is the whole ritual. A few things in the repo exist specifically to keep
it that short:

- **`.nvmrc`** — both machines run the same Node major. Mismatched Node is the
  usual source of "works on my laptop" lockfile churn.
- **`.gitattributes`** — `* text=auto eol=lf`. Without it Windows checks out
  CRLF and commits CRLF, so every file one machine touches becomes a
  whole-file diff on the other, burying real changes and ruining `git blame`.
- **`packageManager` + `engines`** in `package.json` — pins the npm and Node
  versions rather than leaving them to whatever is installed.
- **`.vscode/`** — shared editor settings and extension recommendations, so
  formatting does not differ by machine.

### Never put this repo inside Google Drive, Dropbox or iCloud Drive

`.git` is thousands of small files, and those clients' sync races with git's
own locking. It corrupts repositories in ways that are genuinely painful to
recover from. Keep the clone somewhere local — `~/Projects/build-ops` — and let
GitHub be the sync.

---

## Commands

| Command | What it does |
|---|---|
| `npm run dev` | Vite dev server on :5173 |
| `npm run build` | `tsc --noEmit` then `vite build` |
| `npm run typecheck` | Types only, no build |
| `npm run lint` | oxlint |
| `npm test` | vitest, once |
| `npm run test:watch` | vitest, watching |
| `npm run preview` | Serve the production build locally |
| `./scripts/list-gemini-models.sh` | List Gemini models your key can actually call |

---

## Stack

- **React 19** + **TypeScript 6** + **Vite 8**, Tailwind 4
- **PWA** via `vite-plugin-pwa` — installable, with an IndexedDB offline queue
  so a site with bad signal still captures
- **Supabase** — Postgres with row-level security, auth, roles
  (`admin` / `user` / `guest`), project membership, storage
- **Vercel** serverless functions under `api/` for every AI call
- **Google Gemini** for transcription, extraction, invoice OCR and the daily
  digest

### Why the AI calls are all server-side

Every Gemini call goes through `api/*.ts`. No client code holds or sends an API
key, and no route accepts one from a request body. Both predecessor apps got
this wrong in different ways — one shipped a browser-side call reading a key
from `localStorage`, the other had an unauthenticated proxy with wildcard CORS
that would bill OCR to the project key for anyone who found it. `AGENTS.md` #2
records the detail.

---

## Before you change anything

**Read [`AGENTS.md`](./AGENTS.md).** Four rules, each written after something
broke in production:

1. Gemini model names — one place, env-overridable, never guess an id
2. Gemini calls stay server-side — no client fallback
3. `api/*.ts` relative imports need an explicit `.js` extension
4. Supabase migrations are additive-only

Rules 1 and 3 each caused multi-day production outages that a clean local build
did not catch. They are not style preferences.

---

## Project layout

```
api/                      Vercel serverless functions (all Gemini calls)
  extract.ts              transcript -> structured site-log data
  transcribe.ts           audio -> Vietnamese text
  generate-digest.ts      daily digest (cron)
  ocr.ts                  invoice photo -> expense fields
src/
  routes/                 top-level screens, one per nav tab
  components/ui/          design-system primitives
  lib/
    geminiConfig.ts       THE model + all cost/latency guards
    geminiCall.ts         the only place a route talks to Gemini
    expenseTypes.ts       shared construction-cost taxonomy
    expenses.ts           project-scoped Supabase access
    expenseMath.ts        pure derivations (totals, cash position)
    expenseExport.ts      CSV / TSV / XLSX, replaces Drive sync
    expenseMedia.ts       receipt upload + signed URLs
    diaryMedia.ts         voice/photo signed URLs (the bucket is private)
    imageScale.ts         downscaling, shared by receipts and site photos
    saveToDevice.ts       hands originals back to the phone's photo library
    offlineDb.ts          IndexedDB offline queue
    types.ts              shared domain types
supabase/migrations/      additive-only, applied in filename order
scripts/                  operational helpers
```

---

## Status

Phases 1–4 of the merge are done:

1. Siteop skeleton, toolchain aligned, Google Drive sync removed
2. One shared Gemini path for all four API routes, invoice OCR ported
3. Six project-scoped expense tables with row-level security
4. Expense UI — ledger, BVA, vendor balances, export, and receipt capture

5. Signed URLs for diary media, and converting a site photo on a saved entry
   into an invoice
6. `vitest`, and 90 tests over the four pure modules
7. Digest generated on open instead of by a cron that never authenticated;
   photos downscaled before upload; no multi-megabyte base64 in a database row
8. Originals stay on the phone — the diary photo picker offers the camera roll,
   and in-app captures can be saved back to it. Supabase keeps only the
   1600px copy, so a long build does not fill object storage
9. Real app icons, replacing the 1×1 transparent placeholders that made an
   installed home-screen icon blank

### What the tests cover, and why those four

`npm test` covers `expenseMath`, `expenseExport`, `expenseReport` and
`diaryMedia` — the modules that decide what every number in the app says, and
the one that decides whether a photo loads. They are pure, so they are tested
directly rather than through a component.

Each file carries at least one test that exists because of a specific bug:

- **`expenseExport`** — RFC 4180 quoting. The predecessor joined raw values
  with commas, so a vendor named `CTY CP SẮT, THÉP` shifted every following
  column by one. The file opened fine and one row was wrong.
- **`expenseReport`** — a fixed Monday–Sunday week in UTC. Sunday belongs to
  the *end* of a week, and over-budget is judged on cumulative project spend,
  not the week's: a week can look healthy while the category is four times
  over.
- **`expenseMath`** — soft-deleted rows excluded from every aggregate, since
  deletes here are never hard, and an overspend left negative rather than
  clamped to zero.
- **`diaryMedia`** — a reference that cannot be signed is *absent* from the
  returned map, never present-but-broken; render sites depend on that.

All four were checked by deliberately breaking the source and confirming the
tests fail: dropping the soft-delete filter, starting the week on Sunday,
removing CSV quoting, and mapping unsignable references to themselves each
turned the suite red.

Remaining: no receipt has yet gone photo → OCR → ledger row in a real browser
against the live database.
