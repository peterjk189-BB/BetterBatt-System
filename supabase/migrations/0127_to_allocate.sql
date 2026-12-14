-- Operations > To allocate: accepted quotes waiting for a work order (install) or picking slip (supply only).
-- The list itself is worked out live (accepted quote, no work order / supply order yet), so nothing is copied.
-- These columns only hold what the office adds on top:
--   alloc_hold_until / alloc_hold_reason / alloc_hold_note: "On hold until" a date (e.g. waiting for frame stage).
--     A held quote is left out of the red count and moves back to Ready now on that date.
--   alloc_dismissed_at / alloc_dismissed_by: "Not needed" (e.g. the job was done before the new system),
--     so it never shows on the list again.
-- Run once in Supabase -> SQL Editor. Safe to re-run.

alter table projects add column if not exists alloc_hold_until date;
alter table projects add column if not exists alloc_hold_reason text;
alter table projects add column if not exists alloc_hold_note text;
alter table projects add column if not exists alloc_dismissed_at timestamptz;
alter table projects add column if not exists alloc_dismissed_by text;

notify pgrst, 'reload schema';
