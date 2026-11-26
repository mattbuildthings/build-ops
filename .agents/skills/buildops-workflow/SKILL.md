---
name: buildops-workflow
description: >-
  Defines the Lean Build Ops multi-model 3-step delivery workflow (Default vs.
  High-Risk tracks, model routing, verification gates, and review checklist)
  for top-level coordinator threads implementing features or fixes in
  build-ops, and always when touching api/, supabase/, auth, media/storage, or
  expense/finance math.
---

# Build Ops Delivery Workflow

## 1. Scope & Escape Hatch

- Applies to **top-level coordinator threads only** (e.g., **Orchestrator (Neon)**).
- **Delegated agents / subagents:** ignore this workflow and execute only your assigned role directly.
- Skip delegation for Q&A, codebase exploration, and trivial 1-file edits — **except** when touching any High-Risk trigger path below.

## 2. Coordinator & Model Routing (3-Step Loop)

- **Coordinator:** **Orchestrator (Neon)** (main thread)
  - Classifies each task as **Default Track** or **High-Risk Track**.
  - Calls `orchestrator_capabilities` once per thread before the first `delegate_task`.
  - Fixes small review findings directly in the main thread (no extra delegate round-trips for minor nits).
  - Opens and manages PRs.

### Default Track (~80% of tasks: UI, components, refactors, pure logic, bug fixes)

1. **Plan:** Coordinator plans directly in the main thread (files to touch, edge cases, verification commands).
2. **Build & Verify:**
   - General React / TypeScript / Vitest work: **Claude Sonnet 5.5** (`effort: high`).
   - Layout / design-system-heavy UI: **Gemini 4 Neon** (`thought_level: high`) — consult `.claude/skills/site-ops-design/SKILL.md` when designing UI.
   - Builder runs the local verification gate before handing back.
3. **Fresh-Context Review & Ship:**
   - **1 reviewer from the opposite provider:**
     - If Claude built: **Gemini 4 Neon** (`thought_level: high`) reviews the diff + `ui-shots/*.png` (when UI changed).
     - If Gemini built: **Claude Opus 5.5** (`effort: high`) reviews the diff.
   - Fix small findings in the main thread, then open the PR.

### High-Risk Track (auto-triggered by Section 3)

1. **Plan:** **Claude Opus 5.5** (`effort: high`) — architecture, security/RLS & invariant plan before any edits.
2. **Build & Verify:**
   - Standard backend / SQL: **Claude Sonnet 5.5** (`effort: high`).
   - Auth, passkeys, RLS policies, or finance core: **Claude Opus 5.5** (`effort: high`).
   - Runs full local verification gate (+ `npm run ui` if UI touched).
3. **Fresh-Context Review & Ship:**
   - **2 parallel fresh-context reviewers:**
     - **Claude Opus 5.5** (`effort: high` or `xhigh`): security, RLS, native ESM `.js` imports, Gemini/cost guards, and bookkeeping invariants.
     - **Gemini 4 Neon** (`thought_level: high`): UX, Vietnamese/English i18n, PWA/offline edge cases, and `ui-shots/*.png` visual check.
   - Fix findings, push feature branch, **verify the live Vercel preview deployment** (mandatory when `api/*.ts` or any file it imports changed), then open/merge the PR.

### Optional Sweep Utility & Model Maintenance

- **Optional utility:** For very large read-only codebase or migration sweeps, optionally fan out a helper on **Claude Haiku 5.5** or **Gemini 4 Hydrogen**; skip otherwise to avoid handoff overhead.
- **Maintaining model names:** Model names live **only in this file**. If a model or provider is disabled or updated in T3 Code, report it to the user rather than silently downgrading, and update this file in one place.

## 3. Automatic High-Risk Triggers

Use the **High-Risk Track** whenever a change touches any of:

1. **`api/*.ts`** or anything imported by it (`src/lib/geminiConfig.ts`, `src/lib/geminiCall.ts`, `src/lib/serverSupabase.ts`, `src/lib/diaryExtraction.ts`, `src/lib/webauthnServer.ts`, etc.)
2. **`supabase/migrations/*`**
3. **Auth, roles & passkeys** (`src/components/AuthScreen.tsx`, `src/lib/passkeys.ts`, `src/lib/invites.ts`, `api/passkey.ts`)
4. **Media & device-save flow** (`src/lib/diaryMedia.ts`, `src/lib/expenseMedia.ts`, `src/lib/saveToDevice.ts`, `src/lib/imageScale.ts`)
5. **Financial / bookkeeping core** (`src/lib/expenseMath.ts`, `src/lib/expenses.ts`, `src/lib/expenseExport.ts`, `src/lib/vendors.ts`)

## 4. Verification Gates (Step 2 & Step 3)

- **Every change:** `npm run typecheck && npm run lint && npm test && npm run build`
- **Any UI / layout / copy change:** run `npm run ui` (`scripts/ui-harness.cjs` with `npm run dev` running) and visually inspect the **1440px desktop**, **390px phone**, and **signed-out** screenshots in `ui-shots/`.
- **Any `api/*.ts` (or imported module) change:** push a feature branch and test the **Vercel preview URL** directly before merging to `main` (local builds do not catch missing `.js` ESM extensions or live Gemini 404s).
- **Dependencies:** `npm ci` only — never `npm install`.

## 5. Review Checklist (Hand to Step 3 Reviewers)

- **Serverless & AI:** Explicit `.js` on all `api/*.ts` relative imports; Gemini calls go through `generateWithLimits` + `GEMINI_MODEL` (no hardcoded snapshots, no client keys, no fake fallbacks, `json: true` on JSON routes); `requireUser` + `getUserRole` + `bumpAiUsage` + payload caps intact.
- **Supabase & Storage:** Additive-only migrations; RLS verified via `pg_class.relrowsecurity` and policies dropped by enumerating `pg_policies`; private buckets use signed URLs (`diaryMedia.ts` / `expenseMedia.ts`), never `getPublicUrl()`; zero base64 media written to Postgres.
- **Bookkeeping & Tests:** No SheetJS parse calls (`xlsx` write-only); exact-string vendor matching preserved; fixed diary categories normalized (`src/lib/diaryCategories.ts`); `src/lib/*.test.ts` modules stay pure (no Supabase or DOM initialization at import time).
- **Vietnamese-First & PWA:** Vietnamese string is the `t()` key with English overrides in `src/lib/i18n.tsx`; camera (`capture`) and library (`multiple`) inputs stay separate; `offerOriginalsBeforeSave()` runs before any `await`.
