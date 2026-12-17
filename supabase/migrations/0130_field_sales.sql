-- Field sales: a sales rep's week out on the road engaging new builders.
--
--   sales_prospects          builders being worked on (a prospect becomes a customer
--                            when it's converted; customer_id then links the two)
--   sales_prospect_contacts  director / estimator / supervisor for a prospect
--   sales_sites              builders' building sites, incl. "Spotted a site" from the phone
--   sales_week_plans         one plan per rep per week: draft -> submitted -> approved / returned
--   sales_visits             each planned stop; checked in/out on the phone, outcome recorded
--   crm_tasks.prospect_id    follow-ups from visits land in the rep's CRM "My day"
--
-- Office and admin users only (is_staff()). Run once in Supabase -> SQL Editor. Safe to re-run.

create table if not exists sales_prospects (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  customer_id uuid references customers(id) on delete set null,
  stage text not null default 'Target'
    check (stage in ('Target', 'Contacted', 'Met', 'Quoting', 'Trial job', 'Active account', 'Dormant', 'Lost')),
  lost_reason text,
  rating text check (rating in ('A', 'B', 'C')),
  builder_type text,
  builds_per_year integer,
  build_areas text[] not null default '{}',
  typical_product text,
  avg_value_per_build numeric(12,2),
  current_supplier text,
  why_switch text,
  buys text[] not null default '{}',
  buying_method text,
  lead_source text,
  office_address text,
  office_suburb text,
  phone text,
  email text,
  website text,
  notes text,
  owner_id uuid references profiles(id) on delete set null,
  next_action text,
  next_action_date date,
  archived boolean not null default false,
  created_by uuid references profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_sales_prospects_owner on sales_prospects (owner_id) where not archived;
create index if not exists idx_sales_prospects_customer on sales_prospects (customer_id);

create table if not exists sales_prospect_contacts (
  id uuid primary key default gen_random_uuid(),
  prospect_id uuid not null references sales_prospects(id) on delete cascade,
  name text not null default '',
  role text,
  phone text,
  email text,
  created_at timestamptz not null default now()
);
create index if not exists idx_sales_prospect_contacts on sales_prospect_contacts (prospect_id, created_at);

create table if not exists sales_sites (
  id uuid primary key default gen_random_uuid(),
  prospect_id uuid references sales_prospects(id) on delete cascade,
  address text,
  suburb text,
  lat double precision,
  lng double precision,
  lots text,
  build_stage text,
  sign_builder_name text,
  sign_contact text,
  photo_path text,
  notes text,
  created_by uuid references profiles(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists idx_sales_sites_prospect on sales_sites (prospect_id);

create table if not exists sales_week_plans (
  id uuid primary key default gen_random_uuid(),
  rep_id uuid not null references profiles(id) on delete cascade,
  week_start date not null,
  status text not null default 'Draft' check (status in ('Draft', 'Submitted', 'Approved', 'Returned')),
  work_days numeric(3,1) not null default 5,
  hours_per_day numeric(4,2) not null default 7.6,
  target_pct numeric(5,2) not null default 45,
  submitted_at timestamptz,
  reviewed_by uuid references profiles(id) on delete set null,
  reviewed_at timestamptz,
  review_note text,
  created_at timestamptz not null default now(),
  unique (rep_id, week_start)
);

create table if not exists sales_visits (
  id uuid primary key default gen_random_uuid(),
  rep_id uuid not null references profiles(id) on delete cascade,
  visit_date date not null,
  start_time time,
  duration_min integer not null default 60,
  travel_min integer not null default 0,
  prospect_id uuid references sales_prospects(id) on delete set null,
  site_id uuid references sales_sites(id) on delete set null,
  place_label text,
  address text,
  suburb text,
  visit_type text not null default 'Office meeting',
  meeting_with text,
  purpose text,
  status text not null default 'Planned' check (status in ('Planned', 'Done', 'Missed', 'Cancelled')),
  missed_reason text,
  checkin_at timestamptz,
  checkin_lat double precision,
  checkin_lng double precision,
  checkout_at timestamptz,
  checkout_lat double precision,
  checkout_lng double precision,
  outcome text,
  outcome_notes text,
  left_items text[] not null default '{}',
  stage_after text,
  photo_paths text[] not null default '{}',
  km numeric(7,1),
  created_by uuid references profiles(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists idx_sales_visits_rep_date on sales_visits (rep_id, visit_date);
create index if not exists idx_sales_visits_prospect on sales_visits (prospect_id, visit_date desc);

alter table crm_tasks add column if not exists prospect_id uuid references sales_prospects(id) on delete cascade;
create index if not exists idx_crm_tasks_prospect on crm_tasks (prospect_id);

drop trigger if exists trg_sales_prospects_updated_at on sales_prospects;
create trigger trg_sales_prospects_updated_at before update on sales_prospects
  for each row execute procedure set_updated_at();

-- Data API access (Supabase no longer auto-grants new tables from 2026-10-30).
grant select, insert, update, delete on public.sales_prospects to authenticated, service_role;
grant select, insert, update, delete on public.sales_prospect_contacts to authenticated, service_role;
grant select, insert, update, delete on public.sales_sites to authenticated, service_role;
grant select, insert, update, delete on public.sales_week_plans to authenticated, service_role;
grant select, insert, update, delete on public.sales_visits to authenticated, service_role;

alter table sales_prospects enable row level security;
alter table sales_prospect_contacts enable row level security;
alter table sales_sites enable row level security;
alter table sales_week_plans enable row level security;
alter table sales_visits enable row level security;

drop policy if exists "sales_prospects: staff full access" on sales_prospects;
create policy "sales_prospects: staff full access" on sales_prospects for all using (is_staff()) with check (is_staff());
drop policy if exists "sales_prospect_contacts: staff full access" on sales_prospect_contacts;
create policy "sales_prospect_contacts: staff full access" on sales_prospect_contacts for all using (is_staff()) with check (is_staff());
drop policy if exists "sales_sites: staff full access" on sales_sites;
create policy "sales_sites: staff full access" on sales_sites for all using (is_staff()) with check (is_staff());
drop policy if exists "sales_week_plans: staff full access" on sales_week_plans;
create policy "sales_week_plans: staff full access" on sales_week_plans for all using (is_staff()) with check (is_staff());
drop policy if exists "sales_visits: staff full access" on sales_visits;
create policy "sales_visits: staff full access" on sales_visits for all using (is_staff()) with check (is_staff());

notify pgrst, 'reload schema';
