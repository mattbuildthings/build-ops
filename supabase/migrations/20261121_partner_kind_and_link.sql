-- Đối Tác: partner type and marketing link on project_contacts.
--
-- CRITICAL RULE: Additive-only. Adds two nullable columns to a table created
-- in 20261120_inbox_and_contacts.sql. Alters or drops nothing that exists.
--
-- kind  -- which of the four Đối Tác groups the partner belongs to. The same
--          four groups the app derives vendors into from the nine budget
--          categories (src/lib/vendors.ts), so a hand-added partner and an
--          invoice-derived vendor land in the same place.
-- link  -- the partner's website / Facebook / Zalo / shop page. Restricted to
--          http(s) so nothing but a web address (no javascript: or data: URL)
--          can be stored and later rendered as a clickable link.
--
-- The existing `role` column holds the short note shown after the name,
-- e.g. name "Bob Vu", role "Paint" -> displayed as "Bob Vu (Paint)".
--
-- RLS is unchanged: the per-command policies from 20261120 already cover
-- every column of the table.

ALTER TABLE project_contacts
  ADD COLUMN IF NOT EXISTS kind TEXT CHECK (kind IN ('crew', 'materials', 'ffe', 'other'));

ALTER TABLE project_contacts
  ADD COLUMN IF NOT EXISTS link TEXT CHECK (link ~* '^https?://[^\s]+$' AND length(link) <= 500);
