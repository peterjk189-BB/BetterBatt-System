-- Staff email preferences: which system emails each office/admin user receives.
-- null = every email (the default, so nothing changes for existing users).
-- Otherwise a JSON object of { key: true/false }; a missing key counts as on.
-- Keys: quote_accepted, swms, contractor_invoice, site_visit_done, sent_copy.
-- Run once in Supabase -> SQL Editor. Safe to re-run.

alter table profiles add column if not exists email_prefs jsonb;

notify pgrst, 'reload schema';
