-- Subcontractor onboarding v2: the fuller compliance pack collected by the
-- onboarding link (personal & emergency details, business structure, tickets
-- with expiry dates, WorkCover or personal accident & illness cover, vehicle,
-- work profile, trade references, extra acknowledgements).
-- Run once in Supabase -> SQL Editor. Safe to re-run.

alter table subcontractors
  add column if not exists date_of_birth date,
  add column if not exists emergency_contact text,
  add column if not exists business_structure text,
  add column if not exists acn text,
  -- 'WorkCover' (they employ workers) or 'Personal accident & illness' (sole operator)
  add column if not exists workers_comp_type text,
  add column if not exists workers_comp_insurer text,
  add column if not exists workers_comp_policy text,
  add column if not exists workers_comp_expiry date,
  add column if not exists vehicle_rego text,
  -- [{type, number, issued, expiry}] e.g. Working at heights, EEC Certified Insulation Installer
  add column if not exists tickets jsonb,
  add column if not exists work_types text[],
  add column if not exists service_areas text[],
  add column if not exists equipment text[],
  add column if not exists years_experience integer,
  add column if not exists available_from date,
  -- [{company, contact, phone}]
  add column if not exists trade_references jsonb,
  -- {swms, site_rules, independent_contractor, privacy} -> ISO time ticked
  add column if not exists acknowledgements jsonb;

alter table subcontractor_workers
  add column if not exists whitecard_state text;

alter table attachments drop constraint if exists attachments_category_check;
alter table attachments add constraint attachments_category_check check (
  category in (
    'Photo', 'SWMS', 'Other document', 'White Card', 'Photo ID', 'Driver''s Licence',
    'Profile Photo', 'Site plan', 'Insurance Certificate', 'Other Ticket', 'Signed Agreement',
    'Workers Comp Certificate', 'Working at Heights', 'EEC Certificate', 'First Aid',
    'Asbestos Awareness', 'Vehicle'
  )
);

notify pgrst, 'reload schema';
