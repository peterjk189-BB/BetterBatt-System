-- "Delivered" tick for invoice deliveries. Once ticked, the Calendar chip keeps its colour and shows "✓ Delivered".
-- Run once in Supabase -> SQL Editor. Safe to re-run.
alter table invoices add column if not exists delivered_at timestamptz;
notify pgrst, 'reload schema';
