-- Quote "Round the total (inc GST)" sometimes left the total 1 cent out (e.g. $1,500.01).
-- GST at 10% moves the total in steps of 1.1 cents, so with a whole-cent adjustment about 1 total in 11
-- can't be reached. Keeping the discount/markup to 4 decimals lets the total land exactly.
-- Existing values are unchanged. Run once in Supabase -> SQL Editor. Safe to re-run.

alter table projects alter column quote_markup type numeric(12,4);

notify pgrst, 'reload schema';
