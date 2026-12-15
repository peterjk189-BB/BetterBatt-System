-- Extra stock used on a job (e.g. the contractor ran short and took 3 more packs from the factory).
-- Recorded against the work order on its picking slip. It adds to the job's material cost and, when taken
-- from our warehouse, comes off stock. It does NOT change the work order m², so contractor pay is unchanged.
-- Stored in wo_stock_returns as a negative return (multi / packs below zero), so every report that already
-- counts manual returns (Business dashboard, Profit & Loss) counts it as extra cost with no other change.
-- Run once in Supabase -> SQL Editor. Safe to re-run. Needs 0089 (wo_stock_returns).

alter table wo_stock_returns add column if not exists stock_moved boolean not null default true;

create or replace function add_wo_extra_stock(p_wo uuid, p_part uuid, p_multi numeric, p_pks numeric, p_from_stock boolean, p_note text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not is_staff() then raise exception 'Not authorized'; end if;
  if coalesce(p_multi, 0) < 0 or coalesce(p_pks, 0) < 0 or (coalesce(p_multi, 0) = 0 and coalesce(p_pks, 0) = 0) then
    raise exception 'Enter how many multis or packs were used';
  end if;
  if coalesce(p_from_stock, true) then
    update parts set multi = coalesce(multi, 0) - coalesce(p_multi, 0), pks = coalesce(pks, 0) - coalesce(p_pks, 0) where id = p_part;
  end if;
  insert into wo_stock_returns (work_order_id, part_id, multi, packs, estimated, note, stock_moved)
    values (p_wo, p_part, -coalesce(p_multi, 0), -coalesce(p_pks, 0), false, nullif(trim(p_note), ''), coalesce(p_from_stock, true));
end; $$;
grant execute on function add_wo_extra_stock(uuid, uuid, numeric, numeric, boolean, text) to authenticated;

-- Undo a manual return or an extra: put stock back the way it was (only if stock moved when it was entered).
create or replace function delete_wo_stock_return(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare r wo_stock_returns%rowtype;
begin
  if not is_staff() then raise exception 'Not authorized'; end if;
  select * into r from wo_stock_returns where id = p_id;
  if not found then return; end if;
  if coalesce(r.stock_moved, true) then
    update parts set multi = coalesce(multi, 0) - r.multi, pks = coalesce(pks, 0) - r.packs where id = r.part_id;
  end if;
  delete from wo_stock_returns where id = p_id;
end; $$;
grant execute on function delete_wo_stock_return(uuid) to authenticated;

notify pgrst, 'reload schema';
