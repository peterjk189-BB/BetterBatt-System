-- Supply only quotes get a picking slip straight from the quote (no work order to create).
-- Behind the scenes the picking slip runs on a hidden "supply order" (a work_orders row with is_supply_order = true,
-- numbered SO<quote>), so picking, allocating, returns, shortfall POs, stock and job costing all work exactly as they do
-- for work orders. Supply orders have no contractor and are left out of work order lists, contractor pay, SWMS and inspections.
-- Run once in Supabase -> SQL Editor. Safe to re-run.

alter table work_orders add column if not exists is_supply_order boolean not null default false;
create index if not exists work_orders_supply_order_idx on work_orders(project_id) where is_supply_order;

notify pgrst, 'reload schema';
