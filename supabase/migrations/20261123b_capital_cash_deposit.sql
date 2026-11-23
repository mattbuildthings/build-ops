-- Allow direct cash-on-hand deposits in capital_transactions.
--
-- Previously capital_transactions.type only allowed:
--   'deposit'    = add capital into the bank balance
--   'withdrawal' = move money from bank -> cash on hand (total unchanged)
--
-- Adding 'cash_deposit' lets managers record capital added directly into
-- cash on hand (e.g. cash handed over by the owner) without deducting from
-- the bank balance.
--
-- RLS is unchanged: existing manager-only write policies cover every row.

ALTER TABLE public.capital_transactions
  DROP CONSTRAINT IF EXISTS capital_transactions_type_check;

ALTER TABLE public.capital_transactions
  ADD CONSTRAINT capital_transactions_type_check
  CHECK (type IN ('deposit', 'cash_deposit', 'withdrawal'));
