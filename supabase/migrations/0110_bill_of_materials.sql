-- Bill of materials: a product can "use" other stock items (components).
-- e.g. "Taping of doors and windows" (qty = number of openings) uses High tack tape at 5 LM per opening;
-- set the tape's Coverage to 30 (LM per roll) and 15 openings = 75 LM = 3 rolls.
--
-- On a work order each component becomes its own line (component_of = the task line it belongs to),
-- so the picking slip, purchase order, stock and job costing pick it up like any other stock line.
-- Component lines have no contractor, no date and no pay, and contractors never see them.
-- Run once in Supabase -> SQL Editor. Safe to re-run. Until it is run nothing changes.

create table if not exists part_components (
  id uuid primary key default gen_random_uuid(),
  part_id uuid not null references parts(id) on delete cascade,
  component_part_id uuid not null references parts(id) on delete cascade,
  qty_per_unit numeric(12,4) not null default 1,
  created_at timestamptz not null default now(),
  unique (part_id, component_part_id)
);

grant select, insert, update, delete on public.part_components to authenticated;
grant select, insert, update, delete on public.part_components to service_role;

alter table part_components enable row level security;
drop policy if exists "part_components: staff full access" on part_components;
create policy "part_components: staff full access" on part_components
  for all using (is_staff()) with check (is_staff());

alter table work_order_lines add column if not exists component_of uuid references work_order_lines(id) on delete cascade;
-- true once the office has changed the quantity by hand, so it stops following the task line's qty.
alter table work_order_lines add column if not exists component_manual boolean not null default false;
create index if not exists work_order_lines_component_of_idx on work_order_lines(component_of);

notify pgrst, 'reload schema';
