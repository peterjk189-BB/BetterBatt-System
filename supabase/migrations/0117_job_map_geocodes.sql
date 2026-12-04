-- Maps page: cached map positions for job site addresses.
--
-- The Maps page (office and admin only) pins every quote/job on a map. Each
-- site address is looked up once (OpenStreetMap's free geocoder) and the
-- result kept here, so the page loads instantly next time and the geocoder is
-- never asked for the same address twice.
--
-- key        normalised "address|suburb" (see geoKey in lib/jobMap.ts)
-- precision  'address' = street address found, 'suburb' = only the suburb
--            could be found (pin sits in the suburb centre), 'none' = not found
--
-- Delete a row to make the app look that address up again.
--
-- Run once in Supabase -> SQL Editor. Safe to re-run.

create table if not exists job_geocodes (
  key text primary key,
  query text not null,
  lat double precision,
  lng double precision,
  precision text not null default 'address' check (precision in ('address', 'suburb', 'none')),
  created_at timestamptz not null default now()
);

alter table job_geocodes enable row level security;

drop policy if exists "job_geocodes: staff full access" on job_geocodes;
create policy "job_geocodes: staff full access" on job_geocodes
  for all using (is_staff()) with check (is_staff());

notify pgrst, 'reload schema';
