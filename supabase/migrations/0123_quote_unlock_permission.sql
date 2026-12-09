-- Per-user permission to use "Unlock for a small fix" on a locked (emailed/accepted) quote.
-- Admins can always unlock. Office users can only when this is ticked on the Users page.
-- Also switches it on for Adrian. Run once in Supabase -> SQL Editor. Safe to re-run.

alter table profiles add column if not exists can_unlock_quotes boolean not null default false;

update profiles set can_unlock_quotes = true
where role in ('admin', 'office') and full_name ilike 'adrian%';

notify pgrst, 'reload schema';
