-- Corrective Migration for Siteop — `diary-assets` was a public bucket
-- CRITICAL RULE: Additive-only. Never alter or drop existing tables, and never
-- touch expense_* tables or the `diary_entries` schema. This migration changes
-- only a storage bucket flag and a storage policy.
--
-- MEASURED STATE BEFORE THIS RAN (2026-11-17, project sdfdnxgxbxxbyofmeyzo)
-- ------------------------------------------------------------------------
--   storage.buckets.public for 'diary-assets' ... true
--   siteop_diary_assets_read .................. roles {anon, authenticated}
--   siteop_diary_assets_insert/update/delete .. {authenticated} + siteop_can_write()
--   objects in the bucket ..................... 0
--   diary_entries rows referencing the bucket . 0
--
-- The write side was already correct — a later migration had replaced the
-- 20260813 `FOR ALL TO authenticated, anon` policy with proper per-verb ones
-- gated on siteop_can_write(). Read was missed on both counts: the policy still
-- admitted `anon`, and `public = true` makes that moot anyway, because Supabase
-- serves public buckets over a CDN path that never evaluates RLS at all. Voice
-- notes and site photos would have been readable by anyone with, or able to
-- guess, an object path.
--
-- NOTHING WAS EXPOSED. The bucket is empty, and all 8 non-null photo_url values
-- in diary_entries point at Unsplash stock images from the demo seed. Closing it
-- now, before real site media lands, costs nothing — no URLs to backfill later.
-- This is the same hole that was live on the sibling Expense-Tracking repo's
-- `receipts` bucket, closed there the same day.
--
-- NO WORKING FEATURE IS BROKEN. No upload has ever succeeded: the bucket is
-- empty and there are zero inline base64 fallbacks left in the table either.
-- What changes is that an unused path now fails closed instead of open.
--
-- *** FOLLOW-UP REQUIRED BEFORE MEDIA UPLOAD SHIPS ***
-- src/lib/offlineStore.ts (uploadMediaToSupabase) calls getPublicUrl() and
-- stores the result in diary_entries.voice_url / photo_url. getPublicUrl() does
-- NOT fail on a private bucket — it returns a well-formed URL that 403s when
-- anything loads it. So that code still compiles and still "succeeds" while
-- writing a dead URL. The fix is to store the object path and mint a signed URL
-- at render time; the call site carries a comment listing every render site to
-- update. Do NOT "fix" it by making the bucket public again.

UPDATE storage.buckets SET public = false WHERE id = 'diary-assets';

-- Replace the anon-readable policy with an authenticated-only one.
DROP POLICY IF EXISTS "siteop_diary_assets_read" ON storage.objects;

CREATE POLICY "siteop_diary_assets_read" ON storage.objects
  FOR SELECT TO authenticated
  USING (bucket_id = 'diary-assets');

-- Legacy policy from 20260813 that granted anon FOR ALL. Already superseded in
-- the live database, but dropped explicitly so it cannot return via an
-- out-of-order replay into a fresh environment.
DROP POLICY IF EXISTS "Allow authenticated and anon access on diary-assets" ON storage.objects;

-- Granularity note: this grants any signed-in user read of any object in the
-- bucket, rather than only media from projects they belong to. Matching
-- siteop_can_see_entry() would require the object path to encode the entry or
-- project id, which the current upload path does not do. That belongs with the
-- signed-URL work above and the merge's project_id scoping. Authenticated-only
-- is a strict improvement over world-readable in the meantime.

-- ---------------------------------------------------------------------------
-- VERIFICATION — run after applying. Do not skip; 20260910b is the standing
-- reminder that storage/RLS config can look right while being wrong.
-- ---------------------------------------------------------------------------
-- (a) Must return false.
--     SELECT public FROM storage.buckets WHERE id = 'diary-assets';
--
-- (b) Must return zero rows — no storage policy may mention anon.
--     SELECT policyname, roles, cmd FROM pg_policies
--     WHERE schemaname = 'storage' AND tablename = 'objects'
--       AND 'anon' = ANY (roles);
--
-- Confirmed on 2026-11-17 after applying: public = false, 0 policies admitting
-- anon, and the four remaining policies are all {authenticated}.
