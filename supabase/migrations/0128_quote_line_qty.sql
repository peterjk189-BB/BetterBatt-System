-- Supply only quotes: enter a line by quantity (packs / rolls / boxes) instead of m².
-- qty_packs is the number typed when a line is entered by quantity; null = entered by m² as before.
-- qty_m2 is still saved (packs x coverage, rounded down to the cent) so work orders, picking slips,
-- invoices, job m² and reports keep working unchanged and come out at exactly the packs typed.
-- Run once in Supabase -> SQL Editor. Safe to re-run.

alter table project_lines add column if not exists qty_packs integer;

notify pgrst, 'reload schema';
