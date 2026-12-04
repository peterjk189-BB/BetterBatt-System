-- One auto-booked inspection per work order.
--
-- When two installers each complete their own SWMS for the same work order
-- at about the same time, both "SWMS completed" calls could check for an
-- existing inspection before either had saved one, and the job was booked
-- for inspection twice (e.g. 22 Welwood Court, Clarinda, Dec 2026).
--
-- auto_booked marks inspections the app books itself when a SWMS is
-- completed. The unique index lets only one live (not archived) auto-booked
-- inspection exist per work order, so the database refuses the second one
-- however close together the two saves are. Inspections the office creates
-- by hand, and re-inspections after a FAIL, are not affected.
--
-- Run once in Supabase -> SQL Editor. Safe to re-run.

alter table inspections add column if not exists auto_booked boolean not null default false;

create unique index if not exists uq_inspections_auto_booked_work_order
  on inspections (work_order_id)
  where auto_booked and not archived and work_order_id is not null;
