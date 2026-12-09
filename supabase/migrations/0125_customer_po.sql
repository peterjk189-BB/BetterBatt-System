-- Customer PO on quotes.
-- Builders often send their own purchase order number for a job. It goes in "Customer PO #" at the top of
-- the quote (beside the customer) and can be filled in after the quote is locked, as POs often arrive after
-- acceptance. Office only for now: it is not printed on the customer's quote. A revised quote (Q1125-A)
-- keeps the PO; "Duplicate for other units" leaves it blank, as each unit usually gets its own PO.
-- Run once in Supabase -> SQL Editor. Safe to re-run.

alter table projects add column if not exists customer_po text;

notify pgrst, 'reload schema';
