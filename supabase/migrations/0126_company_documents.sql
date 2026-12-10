-- Company documents: Better Batt's own insurance and business papers (public liability first).
-- Builders ask for the company's public liability certificate of currency from time to time. The office uploads
-- each certificate on the Company Documents page with its insurer, policy number, cover and expiry. Uploading a
-- renewed certificate makes it the current one; older ones stay as history. Office and admin users only.
-- company_document_sends logs every time a certificate is emailed to a customer, so the customer record can
-- show who has the current certificate and when it went.
-- Files live in the existing "attachments" storage bucket under company-documents/ (staff already have access).
-- Run once in Supabase -> SQL Editor. Safe to re-run.

create table if not exists company_documents (
  id uuid primary key default gen_random_uuid(),
  doc_type text not null default 'Public liability',
  insurer text,
  policy_number text,
  cover_amount numeric(14,2),
  start_date date,
  expiry_date date,
  storage_path text,
  file_name text,
  notes text,
  is_current boolean not null default true,
  uploaded_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists company_documents_type_idx on company_documents (doc_type, is_current);

create table if not exists company_document_sends (
  id uuid primary key default gen_random_uuid(),
  document_id uuid references company_documents(id) on delete set null,
  customer_id uuid references customers(id) on delete set null,
  project_id uuid references projects(id) on delete set null,
  sent_to text not null,
  sent_by text,
  sent_at timestamptz not null default now()
);
create index if not exists company_document_sends_customer_idx on company_document_sends (customer_id, sent_at desc);

grant select, insert, update, delete on public.company_documents to authenticated, service_role;
grant select, insert, update, delete on public.company_document_sends to authenticated, service_role;

alter table company_documents enable row level security;
drop policy if exists "company_documents: staff full access" on company_documents;
create policy "company_documents: staff full access" on company_documents
  for all using (is_staff()) with check (is_staff());

alter table company_document_sends enable row level security;
drop policy if exists "company_document_sends: staff full access" on company_document_sends;
create policy "company_document_sends: staff full access" on company_document_sends
  for all using (is_staff()) with check (is_staff());

notify pgrst, 'reload schema';
