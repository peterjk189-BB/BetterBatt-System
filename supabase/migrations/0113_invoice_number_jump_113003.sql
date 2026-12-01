-- Move invoice numbering on to INV-113003 (requested 1 Dec 2026).
-- The next invoice (or credit note) created gets number 113003; existing invoices keep their numbers.
-- Safe to run more than once: it never moves the counter backwards.
select setval(
  'invoice_number_seq',
  greatest(113002, (select coalesce(max(invoice_number), 0) from invoices)),
  true
);

-- Check: should show 113003.
select last_value + 1 as next_invoice_number from invoice_number_seq;
