-- Duplicate a quote for other units on the same site.
-- A builder with several units/townhouses on one site gets a separate quote per unit. "Duplicate for
-- other units" copies the quote (customer, products, m2, options, travel allowance, notes) into new
-- quotes with their own numbers, and links them all with site_group so the office can see the units
-- together (site total, mark several accepted at once). Customers never see the link.
-- site_group = id of the first quote on the site. Run once in Supabase -> SQL Editor. Safe to re-run.

alter table projects add column if not exists site_group uuid references projects(id) on delete set null;
alter table projects add column if not exists copied_from uuid references projects(id) on delete set null;
create index if not exists projects_site_group_idx on projects (site_group);

notify pgrst, 'reload schema';
