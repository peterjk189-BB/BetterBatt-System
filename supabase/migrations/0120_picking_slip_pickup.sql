-- Picking slip: how the stock leaves the warehouse — delivered by us, collected by the contractor,
-- or collected by the customer — plus an optional AM/PM slot. Pick-ups show amber on the Calendar.
-- The existing stock_delivery_date is used as the delivery or pick-up date, and the existing
-- materials_delivered_at tick doubles as "Picked up".
-- Run once in Supabase -> SQL Editor. Safe to re-run.

alter table work_orders
  add column if not exists stock_method text not null default 'delivery',
  add column if not exists stock_time_slot text;

alter table work_orders drop constraint if exists work_orders_stock_method_check;
alter table work_orders add constraint work_orders_stock_method_check
  check (stock_method in ('delivery', 'contractor_pickup', 'customer_pickup'));

alter table work_orders drop constraint if exists work_orders_stock_time_slot_check;
alter table work_orders add constraint work_orders_stock_time_slot_check
  check (stock_time_slot is null or stock_time_slot in ('AM', 'PM'));

notify pgrst, 'reload schema';
