# Build Ops — context for Claude

One mobile PWA for Vietnamese construction sites: voice site diaries and
invoice OCR. Merges two predecessor apps, `siteop` and `Expense-Tracking`.

**Read [`AGENTS.md`](./AGENTS.md) before touching anything under `api/`, the
Gemini config, or Supabase.** Its four rules were each written after a
production failure, and two of them describe bugs that a clean local build does
not catch.

## Commands

- Dev: `npm run dev` (:5173)
- Build: `npm run build` (`tsc --noEmit && vite build`)
- Types only: `npm run typecheck`
- Lint: `npm run lint` (oxlint)
- Test: `npm test` (vitest, `src/**/*.test.ts`). Config is `vitest.config.ts`,
  deliberately separate from `vite.config.ts` so tests do not load the PWA
  plugin. Only pure modules are tested; keep them pure — `expenseMath.ts`
  imports from `expenses.ts` with `import type` only, so no Supabase client is
  constructed at import time, and `expenseExport.ts` touches `document` only
  inside the two functions no test calls.
- UI check: `npm run ui` (needs `npm run dev` running in another terminal).
  Screenshots every screen at 1440px and 390px and exits non-zero on any page
  error. See below.
- Install: **`npm ci`**, never `npm install` — `install` re-resolves and
  produces lockfile churn that shows up as a spurious diff on the other machine

## Delivery workflow

Top-level threads only, for features/fixes (not Q&A or trivial 1-file edits):
follow `.agents/skills/buildops-workflow/SKILL.md`.
Always use it for: `api/`, `supabase/`, auth, media/storage, and expense/finance math.
Delegated agents: ignore this — do your assigned role.

## Non-obvious things that will bite

**Every Gemini call is server-side.** `api/*.ts` only. No client code may hold
or send an API key, and no route may accept one from a request body. Both
predecessor apps violated this differently: one shipped a browser-side Gemini
call reading `localStorage.gemini_api_key`, the other had an unauthenticated
proxy with `Access-Control-Allow-Origin: *` that honoured a caller-supplied
key, making it an open relay billing the project. Do not reintroduce either.

**Never fabricate a result when AI fails.** `Expense-Tracking` had a
`simulateLocalParsing()` fallback returning a hardcoded 1,610,000 VND expense
from a real-sounding vendor, with `confidenceScore: 95` and an `aiReasoning`
string claiming extraction succeeded. Because the UI files anything ≥90
confidence as verified, invented amounts entered the ledger marked verified. In
a bookkeeping app a visible error always beats a confident fabrication. If AI
cannot run, throw.

**Never guess a Gemini model id.** A wrong id fails at *call* time with a 404 —
`tsc` and `vite build` both pass happily with a model that does not exist. Run
`./scripts/list-gemini-models.sh` and confirm against a real request. As of
2026-11-17, `gemini-1.5-flash`, `gemini-1.5-pro` and `gemini-2.0-flash` are all
retired; the oldest served is `gemini-2.5-*`. `gemini-4-hydrogen` is confirmed
working. See AGENTS.md #1.

**`api/*.ts` relative imports need an explicit `.js` extension.**
`from '../src/lib/foo.js'`, pointing at the `.ts` source. `package.json` has
`"type": "module"`, so Vercel resolves these with Node's native ESM loader.
Without the extension you get `ERR_MODULE_NOT_FOUND` at module-load time,
surfacing as a bare `FUNCTION_INVOCATION_FAILED` with no stack trace. This
builds and typechecks fine locally and only fails in the deployed function —
verify on a preview deployment. See AGENTS.md #3.

**Supabase migrations are additive-only.** Never alter or drop existing tables.
Enabling RLS is not the same as being protected: check `pg_class.relrowsecurity`
directly, and drop policies by *enumerating* `pg_policies` rather than by
guessed name. A migration that drops a policy by a guessed name reports success
while leaving the hole open.

**Storage buckets are private.** `diary-assets` is private as of
`20261117_lock_down_diary_assets_bucket.sql`. `getPublicUrl()` does *not* fail
on a private bucket — it returns a well-formed URL that 403s on load. Do not
"fix" a broken image by making a bucket public.

So **what the database holds is a storage path, not a URL**, even though the
columns are named `voice_url` / `photo_url` (additive-only migrations; renaming
them would break existing readers). `src/lib/diaryMedia.ts` signs them at
render time — `useSignedDiaryMedia(refs)` for a screen, `resolveDiaryMedia(ref)`
for a one-off, `storagePathFor(ref)` to get a deletable path. It handles all
three reference shapes in the wild: a bare path (written now), a legacy public
URL from when the bucket was public (path recovered and re-signed, so old rows
start working again), and a `data:` URL from the upload-failure fallback. A
reference that cannot be signed is *absent* from the returned map, so render
sites must treat a missing key as "no media" rather than passing `undefined`
to an `<img>`. Receipts have their own equivalent in `expenseMedia.ts`.

## Language

Vietnamese is the default; English is secondary behind a toggle in the navbar.
Default locale is `vi` with **no browser-language sniffing** — a Vietnamese
phone and an English phone should both open in Vietnamese. All AI prompts are
Vietnamese.

**The Vietnamese text is the translation key.** `t('Thêm chi phí')` returns the
English when the language is English and otherwise returns its own argument,
so `src/lib/i18n.tsx` stores only English overrides. A key missing from that
table renders as correct Vietnamese — chosen deliberately over a semantic key
union, where a typo renders `expenses.ledger.empty` at a user.

`t` is a plain module function, not a hook, so `src/lib/*.ts` can translate
too. React does not re-render on a module variable changing, so
`LanguageProvider` remounts its subtree when the language changes; switching
language therefore clears transient state, including an unsaved capture form.
That is the trade for every file being able to call `t`.

Two things are deliberately NOT translated. Vietnamese **sample data in form
placeholders** — vendor names, material examples — because someone using the
English UI still types Vietnamese vendor names. And the **language toggle's own
tooltip**, which names the language you would switch *to*.

`categoryLabel()` and `roleLabel()` pick from paired maps keyed by the
taxonomy/role code rather than going through `t()`: the code is the stable
identifier, and routing them through Vietnamese text would make a label depend
on a string that is itself a translation. `categoryLabel` previously defaulted
to `'vi'` and every call site took the default, which is why
`CATEGORY_LABELS_EN` sat unused for so long.

Coverage is ~96% of component and route strings. What remains is template
literals that interpolate a value mid-sentence; they fall back to Vietnamese,
which is why the fallback design matters.

The nine-code construction expense taxonomy (`phần_thô_vật_tư`,
`hoàn_thiện_nhân_công`, …) is the shared vocabulary for both expenses and
voice-note extraction. Keep them emitting the same codes.

**Diary categories are one fixed list**, `src/lib/diaryCategories.ts`: Xây thô ·
Xây hoàn thiện · Điện nước (MEP) · Vật tư · Thiết bị / Máy móc · An toàn lao
động (HSE) · Tiến độ / Thời tiết · Khác. The extract prompt is built from it,
`/api/extract` passes whatever the model returns through
`normalizeDiaryCategory`, and the editor and Nhật Ký chips list exactly it.
There used to be three lists (prompt, editor, whatever old rows held) and the
filter built its chips from the values it found, so each new AI wording became
a new chip. Old wordings are mapped **at read time**, not rewritten — most old
entries are filed and locked. Always store the Vietnamese name; the editor once
stored `t('Khác')`, i.e. "Other" in English mode. These are NOT the nine-code
expense taxonomy, which budgets money.

## Working across two machines

Developed from both a MacBook Air and a Windows PC. `.nvmrc`, `.gitattributes`
(`eol=lf`), `packageManager`, `engines` and `.vscode/` all exist to keep the
two consistent — don't remove them. The clone must never live inside Google
Drive, Dropbox or iCloud Drive; their sync corrupts `.git`.

**Ask Gemini for JSON, don't scrape it.** `generateWithLimits(..., { json: true })`
sets `responseMimeType: 'application/json'`, so the reply parses with a plain
`JSON.parse`. Every route used to carry the same
`responseText.match(/\{[\s\S]*\}/)` scrape, which takes first-brace to
last-brace and silently mis-parses prose containing a brace, or two objects in
one reply. Don't reintroduce it. `/api/transcribe` is the exception — it
legitimately returns plain text.

## Status

Phase 2 done. Phase 1 brought the Siteop skeleton, aligned toolchain and
removal of Google Drive sync. Phase 2 unified the AI layer: `/api/ocr` ported
onto the shared `geminiCall`/`geminiConfig` path with auth, the daily call
limit and all the cost guards; the nine-code expense taxonomy moved to
`src/lib/expenseTypes.ts` as shared vocabulary; all three JSON routes moved to
responseMimeType.

Phase 3 added six project-scoped expense tables with RLS. Phase 4 ported the
expense UI: the Chi Phí ledger, Báo Cáo (BVA + vendors + export), and the
capture/review/edit flow that drives `/api/ocr`.

Phase 5 closed the last two gaps: diary media moved onto signed URLs (it had
been writing dead `getPublicUrl()` links), and a site photo on an
already-saved entry can now be converted into an invoice from the diary detail
sheet — the photo is copied into the expense flow, not moved, so it stays on
the entry and a locked entry is never written to. The app also stopped calling
itself Siteop; the `siteop_` localStorage key prefixes stay, because renaming
them would reset everyone's stored theme and language.

Phase 6 (2026-11-20) restructured navigation to five tabs on phone and desk:
**Ghi Nhận · Nhật Ký · Tài Chính · Đối Tác · Báo Cáo**. Tài Chính is the old
Chi Phí route (id still `expenses`, so `#/expenses` links work) with four
views: Sổ chi phí, Ngân sách (categories expand into quotations beside
invoices), Dòng tiền, Lịch sử. Đối Tác derives vendors from invoices and
quotations (`lib/vendors.ts`; still no vendor table) and holds people & crews
in `project_contacts`. Báo Cáo is a dashboard whose main item is the computed
inbox (`lib/inbox.ts`): open to-dos, invoices "cần kiểm tra", unfiled drafts.
Its priority flags and drag order live in `inbox_item_state`, keyed
`todo:|inv:|draft:<uuid>`, shared by the team. Draft quotations are shown as
"dự kiến" and never counted as spent or committed. Công Trình is reached from
the project picker, the daily digest from Nhật Ký.

Phase 7 (2026-11-21) made Đối Tác one list. "Thêm đối tác" writes a
`project_contacts` row: name (must match invoices exactly), `role` used as the
note shown after the name — "Bob Vu (Paint)" via `contactDisplayName` — a
`kind` (one of the four groups; overrides the group inferred from spend) and an
http(s)-only `link` (`safeLink`; the DB CHECK enforces the same). Search is
accent-insensitive over name, note and phone (`vendorMatches`). The invoice and
quote forms load partner names as suggestions so new rows reconcile.

**There is no cron.** `/api/generate-digest` is caller-driven. A `vercel.json`
cron used to fire at 14:00 UTC and was rejected on every run, because Vercel
crons send no `Authorization` header. It was deleted rather than given
credentials: a `CRON_SECRET` plus a service-role key in the Vercel environment
would let any route in `api/` bypass RLS, which is a lot of blast radius for a
digest. `DigestRoute` instead asks for the digest when someone opens the
screen — **only for the date the screen opened on**, because firing on every
date change bills a Gemini call per swipe. A zero-entry day returns early
server-side without calling Gemini, so the automatic request is free on a
quiet day.

**Downscale before anything touches a photo.** `src/lib/imageScale.ts` is
shared: `OCR_MAX_EDGE` (2500) for receipts, `PHOTO_MAX_EDGE` (1600) for site
photos. Diary photos used to go to IndexedDB and Supabase as the raw camera
file — up to ten 3–6MB JPEGs per entry. Measured in Chromium, 4032×3024 of
noise goes 11.7MB → 853KB at `PHOTO_MAX_EDGE`.

**Nothing is ever inlined into the database.** `uploadMediaToSupabase`
returns `string | null`; a failed upload returns null and the entry saves with
its text, numbers, project and timestamps, with the person told which media is
missing. Callers must filter nulls, not write `"null"` into a column. There
used to be a `data:` URL fallback, which put the media *in a Postgres column*
that every list query selecting it then re-read in full — ~4MB of base64 for
one voice note. Object storage and the database are separate quotas and the
database is the smaller, costlier one to bloat; on a 12–18 month build that is
the wrong place for bytes. Do not reintroduce it.

**Diary photos come from TWO inputs, and both must stay.** `cameraInputRef`
has `capture="environment"`; `libraryInputRef` has `multiple` and no
`capture`. Do not collapse them into one picker — that was tried and reverted:

- On **Android 14/15** with recent Chrome, a plain `accept="image/*"` input can
  offer **no camera option at all**, only file selection
  ([crbug 40937303](https://issues.chromium.org/issues/40937303)). A dedicated
  `capture` input is the only way to guarantee the camera opens.
- `capture` takes one shot per tap, so `multiple` beside it does nothing. Only
  the library input can select several.
- The two paths differ in **where the original ends up**. A library photo is
  already in the phone's photo library with iCloud/Google Photos backing it
  up. A `capture` shot is handed to the page and nowhere else: on iOS Safari
  it is **never written to the camera roll**, and no web API can write to
  Photos.

So `photos[]` carries a `source: 'camera' | 'library'` alongside the
downscaled `blob` (uploaded) and the `original` File (never uploaded).
`src/lib/saveToDevice.ts` offers the originals back for `source === 'camera'`
only — offering it for library photos would just make duplicates.

**The hand-off happens as part of saving, not as a button to remember.**
Saving clears `photos[]`, and an in-app original only ever existed in the
page, so a separate "save originals" button meant that forgetting it silently
destroyed them. `offerOriginalsBeforeSave()` runs in both `handleSave` and
`saveOfflineDraft`, gated on the remembered `siteop_keep_originals_v1`
preference (default on).

**It must be the FIRST thing those handlers do, with nothing awaited before
it.** `navigator.share()` needs transient user activation, which expires a few
seconds after the tap — measured in Chromium, activation was still live at
2000ms and gone at 6000ms. A save that awaits `getNextLogNumber()` and several
uploads will exceed that on a site connection, and the share is then rejected
with `NotAllowedError`. WebKit is stricter still. Saving continues whatever
the outcome, and the toast says when the originals did not make it.

**One press cannot do both in a PWA.** Getting a single shutter press to land
in both the app and the camera roll needs a native shell — Capacitor's Camera
plugin has `saveToGallery: true`. That is the only way, and it costs app-store
distribution. The two-button split is the PWA answer.

The **receipt** input keeps `capture` on its own — a receipt is a throwaway
document nobody wants in their camera roll.

**App icons: `maskable` is a separate file from `any`.** `public/` holds
`pwa-192x192.png`, `pwa-512x512.png` (full bleed), `pwa-maskable-512x512.png`
(mark scaled into the central 80% safe zone), `apple-touch-icon.png` (180,
opaque — iOS rounds it itself and turns transparency black) and `favicon.svg`.
The manifest used to declare the *same* full-bleed file as `any maskable`,
which makes Android crop the edges off the mark. All of them were 1×1
transparent placeholders until `fa27ac2`, so an installed home-screen icon was
blank.

The mark is a condensed slab **B** in white on Deep Teal `#1F4B4A` with a
Signal Orange `#E8632B` dot, echoing the `buildops.` wordmark. It is drawn as
**vector paths, not text** — an SVG favicon cannot rely on a webfont, and Big
Shoulders is loaded from Google Fonts. Regenerate by editing `favicon.svg` and
re-rendering the PNGs from it at 192/512/180; do not introduce a font
dependency.

**`npm audit` will always show two highs on `xlsx`, and that is expected.**
SheetJS left the npm registry, so npm's copy is frozen at 0.18.5 (2022) while
the fixes landed in 0.19.3 and 0.20.2 on the vendor's own CDN — hence "no fix
available". Neither advisory is reachable: both are in the **parsing** path
(GHSA-4r6h-8v6p-xvw6 is `AV:L/UI:R`, a crafted workbook somebody opens;
GHSA-5pgg-2g8v-p4x9 is a ReDoS on hostile input), and `expenseExport.ts` only
writes, from rows this app generated, in the user's browser.

So the mitigation is a constraint: **never introduce a SheetJS parse call.**
`expenseExport.test.ts` asserts it. If the app ever needs to *read* a
workbook, both advisories go live and `xlsx` must first move to the SheetJS
CDN build (`https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz` in
`package.json`, which makes `npm ci` depend on that host) or be replaced with
a maintained writer.

**Every screen past the login is checkable without a login.**
`scripts/ui-harness.cjs` answers every request to the Supabase host inside the
browser from fixtures, and satisfies auth by seeding the session key
supabase-js reads from localStorage — so it needs **no test-only branch in
`src/`**, nothing reaches the live project, and no account is created. Keep it
that way: an auth bypass that ships is worse than a screen nobody has seen.

It exists because the alternative kept costing. A FAB was once styled with two
Tailwind classes that do not exist — an unknown utility compiles to nothing, so
it built, linted, typechecked and rendered an invisible button — and the first
desktop layout was shipped on the strength of reading the JSX. Run it after any
layout change. The mock returns each table's whole fixture array and ignores
the query string, so it checks layout and wiring, **not** filtering or ordering.

**Vendor balances reconcile by exact string**: `vendor_quotations.vendor_name`
is matched against `expenses.merchant`. There is no vendor table and no id,
because invoices arrive by OCR with whatever the receipt header says. A name
that differs by so much as case reconciles to nothing, silently, and both the
contract and the payments then read wrong. The quotation form suggests known
merchants and warns on a near-miss; keep that if the form changes.
