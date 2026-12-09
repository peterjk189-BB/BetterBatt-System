-- Site supervisor on quotes and work orders.
-- The quote's contact is usually the estimator or director who approves the quote; the person the
-- contractor deals with on site is the builder's site supervisor. The quote gets its own site
-- supervisor (name, phone, email), editable even after the quote is locked, and it is copied onto the
-- work order when the work order is made from the quote. The work order keeps its own copy so the
-- office can change it there if the supervisor changes for that job. Contractors see the supervisor
-- (with tap-to-call) on their work order. Customers never see it on the quote.
-- Run once in Supabase -> SQL Editor. Safe to re-run.

alter table projects add column if not exists site_supervisor_name text;
alter table projects add column if not exists site_supervisor_phone text;
alter table projects add column if not exists site_supervisor_email text;

alter table work_orders add column if not exists site_supervisor_name text;
alter table work_orders add column if not exists site_supervisor_phone text;
alter table work_orders add column if not exists site_supervisor_email text;

notify pgrst, 'reload schema';
