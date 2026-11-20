-- Báo Cáo inbox + people & crews (Đối Tác).
--
-- CRITICAL RULE: Additive-only. Creates two new tables and adds one nullable
-- column to todo_items. Alters or drops nothing that exists.
--
-- 1. project_contacts -- people and crews who are not app users and not
--    (necessarily) suppliers: a formwork crew lead, the owner's architect, a
--    site supervisor without an account. Shown in the Đối Tác tab under
--    "Người & đội thi công", and assignable to inbox tasks. Vendors still come
--    from invoice merchants and quotation vendor names; this table is only for
--    the people those two places cannot produce.
--
-- 2. todo_items.assignee_contact_id -- a task can now be assigned to a
--    contact as well as to an app user (assignee_id, unchanged). The app sets
--    at most one of the two.
--
-- 3. inbox_item_state -- per-project priority flag and manual order for every
--    item in the Báo Cáo "Cần xử lý" inbox. Most inbox items are computed
--    (an invoice still "cần kiểm tra", a diary draft left unfiled) and have no
--    row of their own to hold an order, so the order lives here, keyed by a
--    stable string: 'todo:<uuid>', 'inv:<uuid>', 'draft:<uuid>'. Shared by
--    the whole project team, so everyone sees the same priorities. A key whose
--    item has gone (invoice verified, draft filed) is simply never displayed.
--
-- Every policy is written PER COMMAND -- never FOR ALL. See
-- 20260918b_split_for_all_write_policies.sql for why: a FOR ALL write policy
-- also widens SELECT. project_id is NOT NULL on both tables because
-- siteop_can_see_project(NULL) is true by design (unscoped rows are global).

-- ---------------------------------------------------------------------------
-- 1. project_contacts
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS project_contacts (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id  UUID NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  name        TEXT NOT NULL CHECK (length(btrim(name)) > 0),
  role        TEXT,
  phone       TEXT,
  created_by  UUID DEFAULT auth.uid(),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS project_contacts_project_idx ON project_contacts (project_id);

ALTER TABLE project_contacts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "siteop_project_contacts_select" ON project_contacts;
CREATE POLICY "siteop_project_contacts_select" ON project_contacts
  FOR SELECT TO authenticated
  USING (siteop_is_manager() OR siteop_can_see_project(project_id));

DROP POLICY IF EXISTS "siteop_project_contacts_insert" ON project_contacts;
CREATE POLICY "siteop_project_contacts_insert" ON project_contacts
  FOR INSERT TO authenticated
  WITH CHECK (siteop_can_write() AND siteop_can_see_project(project_id));

DROP POLICY IF EXISTS "siteop_project_contacts_update" ON project_contacts;
CREATE POLICY "siteop_project_contacts_update" ON project_contacts
  FOR UPDATE TO authenticated
  USING (siteop_can_write() AND siteop_can_see_project(project_id))
  WITH CHECK (siteop_can_write() AND siteop_can_see_project(project_id));

DROP POLICY IF EXISTS "siteop_project_contacts_delete" ON project_contacts;
CREATE POLICY "siteop_project_contacts_delete" ON project_contacts
  FOR DELETE TO authenticated
  USING (siteop_can_write() AND siteop_can_see_project(project_id));

-- ---------------------------------------------------------------------------
-- 2. todo_items.assignee_contact_id
-- ---------------------------------------------------------------------------
ALTER TABLE todo_items
  ADD COLUMN IF NOT EXISTS assignee_contact_id UUID REFERENCES project_contacts (id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS todo_items_assignee_contact_idx ON todo_items (assignee_contact_id);

-- ---------------------------------------------------------------------------
-- 3. inbox_item_state
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS inbox_item_state (
  project_id  UUID NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  item_key    TEXT NOT NULL CHECK (item_key ~ '^(todo|inv|draft):[0-9a-f-]{36}$'),
  is_priority BOOLEAN NOT NULL DEFAULT false,
  sort_order  DOUBLE PRECISION NOT NULL DEFAULT 0,
  updated_by  UUID DEFAULT auth.uid(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (project_id, item_key)
);

ALTER TABLE inbox_item_state ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "siteop_inbox_item_state_select" ON inbox_item_state;
CREATE POLICY "siteop_inbox_item_state_select" ON inbox_item_state
  FOR SELECT TO authenticated
  USING (siteop_is_manager() OR siteop_can_see_project(project_id));

DROP POLICY IF EXISTS "siteop_inbox_item_state_insert" ON inbox_item_state;
CREATE POLICY "siteop_inbox_item_state_insert" ON inbox_item_state
  FOR INSERT TO authenticated
  WITH CHECK (siteop_can_write() AND siteop_can_see_project(project_id));

DROP POLICY IF EXISTS "siteop_inbox_item_state_update" ON inbox_item_state;
CREATE POLICY "siteop_inbox_item_state_update" ON inbox_item_state
  FOR UPDATE TO authenticated
  USING (siteop_can_write() AND siteop_can_see_project(project_id))
  WITH CHECK (siteop_can_write() AND siteop_can_see_project(project_id));

DROP POLICY IF EXISTS "siteop_inbox_item_state_delete" ON inbox_item_state;
CREATE POLICY "siteop_inbox_item_state_delete" ON inbox_item_state
  FOR DELETE TO authenticated
  USING (siteop_can_write() AND siteop_can_see_project(project_id));

-- ---------------------------------------------------------------------------
-- Verification (run after applying; both rows must show true and 4):
--   SELECT c.relname, c.relrowsecurity,
--          (SELECT count(*) FROM pg_policies p WHERE p.tablename = c.relname)
--   FROM pg_class c
--   WHERE c.relname IN ('project_contacts', 'inbox_item_state');
-- ---------------------------------------------------------------------------
