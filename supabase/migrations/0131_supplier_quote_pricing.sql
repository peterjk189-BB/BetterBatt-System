-- Supplier price quotes ("pricing support"): special pack prices a supplier has agreed for some products, under a
-- quote number that must be given on each order to get them (e.g. Fletcher quote 20080425 "Maple Living prices").
-- A purchase order can carry one such quote: its lines then cost at the quote price, the list price is kept beside
-- it, and the PO / PDF show the quote number so the supplier applies the discount.
-- Run once in Supabase -> SQL Editor.

create table if not exists supplier_price_quotes (
  id uuid primary key default gen_random_uuid(),
  supplier_id uuid not null references suppliers(id) on delete cascade,
  quote_number text not null,
  reference text,                 -- the supplier's "Customer Reference", e.g. "Maple Living prices"
  quote_date date,
  valid_to date,                  -- null = no expiry
  notes text,
  archived boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists supplier_quote_prices (
  id uuid primary key default gen_random_uuid(),
  quote_id uuid not null references supplier_price_quotes(id) on delete cascade,
  part_id uuid not null references parts(id) on delete cascade,
  list_price numeric(12,4),       -- price-list pack price at the time (for the discount shown)
  quote_price numeric(12,4) not null,
  unique (quote_id, part_id)
);

grant select, insert, update, delete on public.supplier_price_quotes to authenticated;
grant select, insert, update, delete on public.supplier_price_quotes to service_role;
grant select, insert, update, delete on public.supplier_quote_prices to authenticated;
grant select, insert, update, delete on public.supplier_quote_prices to service_role;

drop trigger if exists trg_supplier_price_quotes_updated_at on supplier_price_quotes;
create trigger trg_supplier_price_quotes_updated_at before update on supplier_price_quotes
  for each row execute procedure set_updated_at();

alter table supplier_price_quotes enable row level security;
drop policy if exists "supplier_price_quotes: staff full access" on supplier_price_quotes;
create policy "supplier_price_quotes: staff full access" on supplier_price_quotes
  for all using (is_staff()) with check (is_staff());

alter table supplier_quote_prices enable row level security;
drop policy if exists "supplier_quote_prices: staff full access" on supplier_quote_prices;
create policy "supplier_quote_prices: staff full access" on supplier_quote_prices
  for all using (is_staff()) with check (is_staff());

-- The quote a purchase order is placed under (number + reference copied so the PO keeps them if the quote is edited).
alter table purchase_orders add column if not exists supplier_quote_id uuid references supplier_price_quotes(id) on delete set null;
alter table purchase_orders add column if not exists supplier_quote_ref text;
-- List price per pack beside the (quote) unit cost, for the discount column.
alter table purchase_order_lines add column if not exists list_cost numeric(12,4);

-- Load Fletcher quote 20080425 (Maple Living prices, 17/12/2026, valid to 31/03/2027) against the Fletcher
-- products already in Inventory, matched on either the current or the legacy Fletcher code.
do $$
declare
  sup uuid;
  q uuid;
begin
  select id into sup from suppliers where name ilike '%fletcher%' and not archived order by created_at limit 1;
  if sup is null then return; end if;
  select id into q from supplier_price_quotes where supplier_id = sup and quote_number = '20080425';
  if q is null then
    insert into supplier_price_quotes (supplier_id, quote_number, reference, quote_date, valid_to, notes)
    values (sup, '20080425', 'Maple Living prices', '2026-12-17', '2027-03-31',
            'Give the quote number when ordering, or normal list price is charged.')
    returning id into q;
  end if;
  insert into supplier_quote_prices (quote_id, part_id, list_price, quote_price)
  select q, p.id, v.list_price, v.quote_price
  from (values
    ('4006102', '901354', 44.10, 42.34),
    ('4006103', '901355', 36.91, 35.43),
    ('4006039', '901414', 32.03, 31.07),
    ('4006040', '901415', 43.19, 41.89),
    ('4006041', '901504', 34.97, 33.92),
    ('4006042', '901505', 47.20, 45.78),
    ('4006043', '901604', 30.66, 29.43),
    ('4006044', '901605', 40.90, 40.08),
    ('4006093', '901217', 43.73, 41.98),
    ('4006094', '901218', 59.05, 56.69),
    ('4006071', '900253', 39.69, 38.90),
    ('4006072', '900256', 53.58, 52.51)
  ) as v(code, legacy, list_price, quote_price)
  join lateral (
    select id from parts
    where not archived and supplier_id = sup and trim(code) in (v.code, v.legacy)
    order by (trim(code) = v.code) desc
    limit 1
  ) p on true
  on conflict (quote_id, part_id) do nothing;
end $$;

notify pgrst, 'reload schema';
