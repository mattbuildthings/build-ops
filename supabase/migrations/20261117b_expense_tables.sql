-- Phase 3: bring expense tracking into the Siteop database, project-scoped.
--
-- CRITICAL RULE: Additive-only. Creates new tables only; alters and drops
-- nothing. (Earlier migrations carry a "never touch expense_* tables" warning
-- from when expenses lived in a separate Supabase project. That separation is
-- what this migration ends, so these tables are now first-class here.)
--
-- WHAT THIS REPLACES
-- ------------------
-- Expense-Tracking ran against its own Supabase project (idckmqtcneozcrqebchd)
-- with a single flat `expenses` table, no project column, no authenticated
-- user, and -- until 2026-11-17 -- a blanket `USING (true)` policy granting
-- the anon role full read/write. Its other state (vendor quotations, capital
-- transactions, category budgets, audit log, opening balances) lived only in
-- the browser's localStorage, so it existed per-device and was lost with the
-- cache.
--
-- Everything here is scoped to a project and protected by the same RLS helpers
-- as diary_entries, which makes expenses multi-project for the first time.
--
-- THE TRAP THIS MIGRATION AVOIDS
-- ------------------------------
-- Every policy below is written PER COMMAND. Not one uses `FOR ALL`.
--
-- `CREATE POLICY ... FOR ALL` applies its USING clause to SELECT as well, and
-- permissive policies are OR'd together -- so a broad "can this person write
-- here?" policy silently becomes an equally broad "can this person read
-- everything here?" policy, overriding the carefully scoped SELECT policy
-- beside it. That is not hypothetical: it shipped on todo_items, entry_flags
-- and daily_digests and was only caught by chance on 2026-09-16. See
-- 20260918b_split_for_all_write_policies.sql.
--
-- DELETES ARE ADMIN-ONLY, BY DESIGN
-- ---------------------------------
-- These are financial records. Normal users soft-delete by setting
-- deleted_at (an UPDATE), which keeps the row and its audit trail. Only an
-- admin can remove a row outright. The ledger reads `WHERE deleted_at IS NULL`.

-- ---------------------------------------------------------------------------
-- Shared category guard.
--
-- The nine codes are mirrored in src/lib/expenseTypes.ts (ExpenseCategory) and
-- in the /api/ocr prompt. Changing the set means changing all three plus a
-- data migration -- these strings are persisted and appear in exports.
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION siteop_is_expense_category(c TEXT)
RETURNS BOOLEAN
LANGUAGE SQL IMMUTABLE
-- search_path pinned, matching the other siteop_* helpers: without it a
-- caller can prepend a schema and shadow what the body resolves.
SET search_path = public
AS $$
  SELECT c IN (
    'pháp_lý',
    'tư_vấn_thiết_kế',
    'phần_thô_nhân_công',
    'phần_thô_vật_tư',
    'hoàn_thiện_nhân_công',
    'hoàn_thiện_vật_tư',
    'nội_thất_thiết_bị',
    'quản_lý_dự_án',
    'chi_phí_khác'
  );
$$;

-- Keeps updated_at honest. The predecessor set it client-side, so a client
-- with a wrong clock, or one that simply forgot, produced rows that sorted
-- incorrectly and broke last-write-wins sync.
CREATE OR REPLACE FUNCTION siteop_touch_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END $$;

-- ---------------------------------------------------------------------------
-- 1. expenses
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS expenses (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id       UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,

  date             DATE NOT NULL,
  -- VND has no minor unit, so scale 0. numeric rather than bigint because the
  -- predecessor stored numeric and some rows carry fractional quantities.
  amount           NUMERIC(14, 0) NOT NULL CHECK (amount >= 0),
  quantity         NUMERIC(14, 3),
  unit             TEXT,
  unit_cost        NUMERIC(14, 2),

  category         TEXT NOT NULL CHECK (siteop_is_expense_category(category)),
  sub_category     TEXT,
  merchant         TEXT NOT NULL DEFAULT '',
  note             TEXT NOT NULL DEFAULT '',
  man_days         NUMERIC(8, 2),

  payment_method   TEXT NOT NULL DEFAULT 'tiền_mặt'
                     CHECK (payment_method IN ('chuyển_khoản', 'tiền_mặt')),

  -- A storage PATH inside the private `diary-assets` bucket, never a URL.
  -- getPublicUrl() does not fail on a private bucket -- it returns a
  -- well-formed URL that 403s on load -- so storing URLs bakes in dead links.
  -- Render with createSignedUrl(image_path). See
  -- 20261117_lock_down_diary_assets_bucket.sql.
  image_path       TEXT,
  image_type       TEXT CHECK (image_type IN ('receipt', 'bank_transfer', 'handwritten')),

  -- Defaults to "needs checking". Never auto-promote to 'đã_xác_minh' from a
  -- confidence score: the predecessor filed anything scoring >= 90 as
  -- verified, which is how a fabricated fallback carrying a hardcoded 95
  -- entered the ledger marked verified. A human verifies.
  status           TEXT NOT NULL DEFAULT 'cần_kiểm_tra'
                     CHECK (status IN ('đã_xác_minh', 'cần_kiểm_tra')),

  -- The model's self-report, advisory only.
  confidence_score NUMERIC(5, 2) CHECK (confidence_score BETWEEN 0 AND 100),
  ai_reasoning     TEXT,

  created_by       UUID,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- Soft delete. The ledger filters on this; only an admin can hard-delete.
  deleted_at       TIMESTAMPTZ,

  -- Original client-generated id ('exp-1724...') from the predecessor, kept so
  -- an import can be re-run idempotently and traced back. Null for new rows.
  legacy_id        TEXT
);

CREATE INDEX IF NOT EXISTS expenses_project_date_idx
  ON expenses (project_id, date DESC) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS expenses_project_category_idx
  ON expenses (project_id, category) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS expenses_merchant_idx
  ON expenses (project_id, merchant) WHERE deleted_at IS NULL;
-- Makes a re-run of the importer a no-op rather than a duplicate.
CREATE UNIQUE INDEX IF NOT EXISTS expenses_legacy_id_key
  ON expenses (project_id, legacy_id) WHERE legacy_id IS NOT NULL;

DROP TRIGGER IF EXISTS expenses_touch_updated_at ON expenses;
CREATE TRIGGER expenses_touch_updated_at
  BEFORE UPDATE ON expenses
  FOR EACH ROW EXECUTE FUNCTION siteop_touch_updated_at();

ALTER TABLE expenses ENABLE ROW LEVEL SECURITY;

CREATE POLICY "siteop_expenses_select" ON expenses
  FOR SELECT TO authenticated
  USING (siteop_is_manager() OR siteop_can_see_project(project_id));

CREATE POLICY "siteop_expenses_insert" ON expenses
  FOR INSERT TO authenticated
  WITH CHECK (siteop_can_write() AND siteop_can_see_project(project_id));

CREATE POLICY "siteop_expenses_update" ON expenses
  FOR UPDATE TO authenticated
  USING (siteop_can_write() AND siteop_can_see_project(project_id))
  WITH CHECK (siteop_can_write() AND siteop_can_see_project(project_id));

CREATE POLICY "siteop_expenses_delete" ON expenses
  FOR DELETE TO authenticated
  USING (siteop_is_admin());

-- ---------------------------------------------------------------------------
-- 2. vendor_quotations  (contracts and quotes, for BVA)
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS vendor_quotations (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id   UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  vendor_name  TEXT NOT NULL,
  title        TEXT NOT NULL DEFAULT '',
  category     TEXT NOT NULL CHECK (siteop_is_expense_category(category)),
  sub_category TEXT,
  amount       NUMERIC(14, 0) NOT NULL CHECK (amount >= 0),
  status       TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('signed', 'draft')),
  date         DATE NOT NULL,
  note         TEXT,
  created_by   UUID,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  legacy_id    TEXT
);

CREATE INDEX IF NOT EXISTS vendor_quotations_project_idx
  ON vendor_quotations (project_id, vendor_name);
CREATE UNIQUE INDEX IF NOT EXISTS vendor_quotations_legacy_id_key
  ON vendor_quotations (project_id, legacy_id) WHERE legacy_id IS NOT NULL;

ALTER TABLE vendor_quotations ENABLE ROW LEVEL SECURITY;

CREATE POLICY "siteop_vendor_quotations_select" ON vendor_quotations
  FOR SELECT TO authenticated
  USING (siteop_is_manager() OR siteop_can_see_project(project_id));

CREATE POLICY "siteop_vendor_quotations_insert" ON vendor_quotations
  FOR INSERT TO authenticated
  WITH CHECK (siteop_can_write() AND siteop_can_see_project(project_id));

CREATE POLICY "siteop_vendor_quotations_update" ON vendor_quotations
  FOR UPDATE TO authenticated
  USING (siteop_can_write() AND siteop_can_see_project(project_id))
  WITH CHECK (siteop_can_write() AND siteop_can_see_project(project_id));

CREATE POLICY "siteop_vendor_quotations_delete" ON vendor_quotations
  FOR DELETE TO authenticated
  USING (siteop_is_admin());

-- ---------------------------------------------------------------------------
-- 3. capital_transactions  (money into the project, and bank -> cash moves)
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS capital_transactions (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  date       DATE NOT NULL,
  amount     NUMERIC(14, 0) NOT NULL CHECK (amount >= 0),
  -- 'deposit'    = nạp vốn vào ngân hàng
  -- 'withdrawal' = rút ngân hàng nhập quỹ tiền mặt
  type       TEXT NOT NULL CHECK (type IN ('deposit', 'withdrawal')),
  note       TEXT NOT NULL DEFAULT '',
  created_by UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  legacy_id  TEXT
);

CREATE INDEX IF NOT EXISTS capital_transactions_project_date_idx
  ON capital_transactions (project_id, date DESC);
CREATE UNIQUE INDEX IF NOT EXISTS capital_transactions_legacy_id_key
  ON capital_transactions (project_id, legacy_id) WHERE legacy_id IS NOT NULL;

ALTER TABLE capital_transactions ENABLE ROW LEVEL SECURITY;

-- Cash position is management information: visible to members, writable only
-- by managers. A foreman logging a cement invoice has no reason to move the
-- project's opening balance.
CREATE POLICY "siteop_capital_transactions_select" ON capital_transactions
  FOR SELECT TO authenticated
  USING (siteop_is_manager() OR siteop_can_see_project(project_id));

CREATE POLICY "siteop_capital_transactions_insert" ON capital_transactions
  FOR INSERT TO authenticated
  WITH CHECK (siteop_is_manager());

CREATE POLICY "siteop_capital_transactions_update" ON capital_transactions
  FOR UPDATE TO authenticated
  USING (siteop_is_manager())
  WITH CHECK (siteop_is_manager());

CREATE POLICY "siteop_capital_transactions_delete" ON capital_transactions
  FOR DELETE TO authenticated
  USING (siteop_is_admin());

-- ---------------------------------------------------------------------------
-- 4. category_budgets  (the B in BVA -- one target per category per project)
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS category_budgets (
  project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  category   TEXT NOT NULL CHECK (siteop_is_expense_category(category)),
  amount     NUMERIC(14, 0) NOT NULL DEFAULT 0 CHECK (amount >= 0),
  updated_by UUID,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (project_id, category)
);

ALTER TABLE category_budgets ENABLE ROW LEVEL SECURITY;

CREATE POLICY "siteop_category_budgets_select" ON category_budgets
  FOR SELECT TO authenticated
  USING (siteop_is_manager() OR siteop_can_see_project(project_id));

CREATE POLICY "siteop_category_budgets_insert" ON category_budgets
  FOR INSERT TO authenticated
  WITH CHECK (siteop_is_manager());

CREATE POLICY "siteop_category_budgets_update" ON category_budgets
  FOR UPDATE TO authenticated
  USING (siteop_is_manager())
  WITH CHECK (siteop_is_manager());

CREATE POLICY "siteop_category_budgets_delete" ON category_budgets
  FOR DELETE TO authenticated
  USING (siteop_is_admin());

-- ---------------------------------------------------------------------------
-- 5. project_finance  (opening balances, one row per project)
--
-- Was build_initial_bank_funds / build_initial_cash_funds in localStorage, so
-- it differed per device and vanished with the cache.
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS project_finance (
  project_id          UUID PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
  initial_bank_funds  NUMERIC(14, 0) NOT NULL DEFAULT 0,
  initial_cash_funds  NUMERIC(14, 0) NOT NULL DEFAULT 0,
  updated_by          UUID,
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE project_finance ENABLE ROW LEVEL SECURITY;

CREATE POLICY "siteop_project_finance_select" ON project_finance
  FOR SELECT TO authenticated
  USING (siteop_is_manager() OR siteop_can_see_project(project_id));

CREATE POLICY "siteop_project_finance_insert" ON project_finance
  FOR INSERT TO authenticated
  WITH CHECK (siteop_is_manager());

CREATE POLICY "siteop_project_finance_update" ON project_finance
  FOR UPDATE TO authenticated
  USING (siteop_is_manager())
  WITH CHECK (siteop_is_manager());

CREATE POLICY "siteop_project_finance_delete" ON project_finance
  FOR DELETE TO authenticated
  USING (siteop_is_admin());

-- ---------------------------------------------------------------------------
-- 6. expense_audit_log  (append-only history)
--
-- Was build_expenses_audit_logs_v2 in localStorage -- which meant the audit
-- trail for a shared ledger was per-device and erasable by the person it was
-- auditing.
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS expense_audit_log (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id  UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  -- Not a foreign key on purpose: the log must outlive a hard-deleted row.
  expense_id  UUID,
  action      TEXT NOT NULL CHECK (action IN ('CREATE', 'UPDATE', 'DELETE', 'RESTORE')),
  snapshot    JSONB,
  description TEXT NOT NULL DEFAULT '',
  actor       UUID,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS expense_audit_log_project_idx
  ON expense_audit_log (project_id, created_at DESC);
CREATE INDEX IF NOT EXISTS expense_audit_log_expense_idx
  ON expense_audit_log (expense_id);

ALTER TABLE expense_audit_log ENABLE ROW LEVEL SECURITY;

-- Append-only: insert and read, no update or delete policy for anyone. An
-- audit trail a user can rewrite is not an audit trail. Even an admin has to
-- go through the service role to alter it.
CREATE POLICY "siteop_expense_audit_log_select" ON expense_audit_log
  FOR SELECT TO authenticated
  USING (siteop_is_manager() OR siteop_can_see_project(project_id));

CREATE POLICY "siteop_expense_audit_log_insert" ON expense_audit_log
  FOR INSERT TO authenticated
  WITH CHECK (siteop_can_write() AND siteop_can_see_project(project_id));

-- ---------------------------------------------------------------------------
-- VERIFICATION -- run after applying. Do not skip: 20260910b and 20260918b are
-- both cases where storage/RLS config looked right while being wrong.
-- ---------------------------------------------------------------------------
--
-- (a) All six tables must show rowsecurity = true.
--     SELECT relname, relrowsecurity FROM pg_class
--     WHERE relname IN ('expenses','vendor_quotations','capital_transactions',
--                       'category_budgets','project_finance','expense_audit_log');
--
-- (b) MUST RETURN ZERO ROWS. Any FOR ALL policy ('*') on these tables silently
--     widens SELECT, which is exactly the 20260918b bug.
--     SELECT tablename, policyname, cmd FROM pg_policies
--     WHERE schemaname='public'
--       AND tablename IN ('expenses','vendor_quotations','capital_transactions',
--                         'category_budgets','project_finance','expense_audit_log')
--       AND cmd = 'ALL';
--
-- (c) MUST RETURN ZERO ROWS -- no policy may admit anon.
--     SELECT tablename, policyname FROM pg_policies
--     WHERE schemaname='public' AND 'anon' = ANY (roles)
--       AND tablename IN ('expenses','vendor_quotations','capital_transactions',
--                         'category_budgets','project_finance','expense_audit_log');
--
-- (d) Cross-project isolation, the thing that actually matters. As a 'user'
--     who belongs to project A only, selecting expenses must return rows from
--     A and nothing from B.
--
-- APPLIED AND VERIFIED 2026-11-17 against sdfdnxgxbxxbyofmeyzo:
--   (a) all six tables rowsecurity = true
--   (b) zero FOR ALL policies
--   (c) zero policies admitting anon
--   (d) isolation tested with a real fixture in a rolled-back transaction --
--       two projects, a 'user' who is a member of one. Saw 2 of 3 expenses,
--       0 from the other project, sum 3,000,000 not 10,999,999, and 1 of 2
--       category budgets.
--
-- Nine negative tests, all passing:
--   insert into another project ........ blocked
--   insert into own project ............ allowed
--   hard DELETE as non-admin ........... blocked
--   soft delete via deleted_at ......... allowed
--   capital_transactions as non-manager  blocked
--   category_budgets as non-manager .... blocked
--   UPDATE the audit log ............... blocked (no policy exists)
--   negative amount .................... rejected by CHECK
--   invalid category ................... rejected by CHECK
