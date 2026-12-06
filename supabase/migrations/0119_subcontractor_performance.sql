-- Subcontractor performance log: builder feedback and conduct concerns (e.g. stock
-- theft, behaviour on site), separate from job inspections. Office/admin only.
-- Run once in Supabase -> SQL Editor. Safe to re-run.

create table if not exists subcontractor_reports (
  id uuid primary key default gen_random_uuid(),
  subcontractor_id uuid not null references subcontractors(id) on delete cascade,
  report_date date not null default current_date,
  kind text not null check (kind in (
    'Builder feedback', 'Quality of work', 'Behaviour', 'Stock / theft', 'Safety', 'Attendance', 'Other'
  )),
  -- How it reflects on them: praise, neutral note, or a problem
  rating text not null default 'Negative' check (rating in ('Positive', 'Neutral', 'Negative')),
  severity text check (severity in ('Minor', 'Serious')),
  customer_id uuid references customers(id) on delete set null,   -- the builder it came from, if any
  reported_by text,                                               -- who raised it (e.g. site supervisor)
  job_ref text,                                                   -- job number or site address
  details text not null,
  action_taken text,
  status text not null default 'Open' check (status in ('Open', 'Resolved')),
  resolved_at timestamptz,
  created_by uuid default auth.uid() references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Data API access (Supabase no longer auto-grants new tables from 2026-10-30).
grant select, insert, update, delete on public.subcontractor_reports to authenticated;
grant select, insert, update, delete on public.subcontractor_reports to service_role;

drop trigger if exists trg_subcontractor_reports_updated_at on subcontractor_reports;
create trigger trg_subcontractor_reports_updated_at before update on subcontractor_reports
  for each row execute procedure set_updated_at();

create index if not exists idx_sub_reports_sub on subcontractor_reports (subcontractor_id, report_date desc);

alter table subcontractor_reports enable row level security;
drop policy if exists "subcontractor_reports: staff full access" on subcontractor_reports;
create policy "subcontractor_reports: staff full access" on subcontractor_reports
  for all using (is_staff()) with check (is_staff());

notify pgrst, 'reload schema';
