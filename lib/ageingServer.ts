// Aged receivables (ageing report): every customer's open invoices as at a date, bucketed by days past due.
// Uses the same maths as customer statements (lib/statements.ts) so the two always agree.
import { ageingOf, emptyAgeing, statementRows, type Ageing, type StatementInvoice, type StatementPayment, type StatementRow } from "@/lib/statements";
import { round2 } from "@/lib/invoices";

export type AgeingCustomer = {
  id: string;
  name: string;
  terms: string;
  email: string;
  phone: string;
  accountHolder: boolean;
  rows: StatementRow[];
  ageing: Ageing;
  oldestDays: number; // most days overdue of any open invoice (0 if nothing overdue)
};

export type AgeingReport = { asOf: string; customers: AgeingCustomer[]; totals: Ageing };

const INV_COLS = "id, invoice_number, kind, customer_id, description, customer_po, total, status, invoice_date, due_date";

/** Supabase returns at most 1000 rows per request, so read every row in pages. */
export async function pagedAll(supabase: any, table: string, cols: string, filter?: (q: any) => any): Promise<any[]> {
  const out: any[] = [];
  for (let from = 0; ; from += 1000) {
    let q = supabase.from(table).select(cols);
    if (filter) q = filter(q);
    const r: any = await q.order("id", { ascending: true }).range(from, from + 999);
    if (r.error) throw new Error(r.error.message);
    out.push(...(r.data ?? []));
    if ((r.data ?? []).length < 1000) break;
  }
  return out;
}

export async function loadAgeing(supabase: any, asOf: string): Promise<AgeingReport> {
  const [invoices, payments, custRes] = await Promise.all([
    pagedAll(supabase, "invoices", INV_COLS, (q) => q.neq("status", "Void").not("customer_id", "is", null)),
    pagedAll(supabase, "invoice_payments", "id, invoice_id, paid_on, amount"),
    supabase.from("customers").select("*"),
  ]);

  const byCust = new Map<string, StatementInvoice[]>();
  for (const i of invoices as StatementInvoice[]) {
    if (!i.customer_id) continue;
    byCust.set(i.customer_id, [...(byCust.get(i.customer_id) ?? []), i]);
  }
  const pays = payments as StatementPayment[];

  const customers: AgeingCustomer[] = [];
  for (const c of (custRes.data ?? []) as any[]) {
    const inv = byCust.get(c.id);
    if (!inv) continue;
    const rows = statementRows(inv, pays, asOf);
    if (rows.length === 0) continue;
    const ageing = ageingOf(rows);
    if (Math.abs(ageing.total) <= 0.005 && rows.every((r) => Math.abs(r.balance) <= 0.005)) continue;
    customers.push({
      id: c.id,
      name: c.name || "—",
      terms: c.payment_terms || "",
      email: c.accounts_contact_email || c.contact_email || "",
      phone: c.contact_phone || "",
      accountHolder: !!c.statement_account,
      rows,
      ageing,
      oldestDays: Math.max(0, ...rows.filter((r) => r.balance > 0).map((r) => r.daysOverdue)),
    });
  }
  customers.sort((a, b) => a.name.localeCompare(b.name));
  return { asOf, customers, totals: sumAgeing(customers) };
}

export function sumAgeing(customers: { ageing: Ageing }[]): Ageing {
  const t = emptyAgeing();
  for (const c of customers) {
    for (const k of ["current", "d1_30", "d31_60", "d61", "total"] as const) t[k] = round2(t[k] + c.ageing[k]);
  }
  return t;
}
