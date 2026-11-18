-- Keep updated_at honest on category_budgets and project_finance.
--
-- 20261117b created siteop_touch_updated_at() and attached it to `expenses`,
-- with the reasoning that a client setting updated_at itself produces rows
-- that sort wrongly when its clock is off, or that silently go stale when it
-- forgets. category_budgets and project_finance were given the column and the
-- DEFAULT now(), but no trigger -- so on the UPDATE half of an upsert the
-- value simply never moved, and setCategoryBudget() was compensating by
-- sending a client timestamp, which is the thing that comment warns against.
--
-- Additive: creates triggers, touches no table definition and no policy. The
-- DROP is of a trigger named right here, not a guessed one.

DROP TRIGGER IF EXISTS category_budgets_touch_updated_at ON category_budgets;
CREATE TRIGGER category_budgets_touch_updated_at
  BEFORE UPDATE ON category_budgets
  FOR EACH ROW EXECUTE FUNCTION siteop_touch_updated_at();

DROP TRIGGER IF EXISTS project_finance_touch_updated_at ON project_finance;
CREATE TRIGGER project_finance_touch_updated_at
  BEFORE UPDATE ON project_finance
  FOR EACH ROW EXECUTE FUNCTION siteop_touch_updated_at();
