import { NextResponse } from "next/server";
import { requireStaff } from "@/lib/invoiceServer";
import { loadAgeing, sumAgeing } from "@/lib/ageingServer";
import { buildAgeingPdf } from "@/lib/ageingPdf";
import { todayAU } from "@/lib/dates";

export const runtime = "nodejs";

// GET /api/statements/ageing/pdf?date=YYYY-MM-DD&detail=1&holders=1&overdue=1
export async function GET(req: Request) {
  const ctx = await requireStaff();
  if (!ctx) return NextResponse.json({ error: "Not authorized" }, { status: 403 });
  const sp = new URL(req.url).searchParams;
  const d = sp.get("date") || "";
  const date = /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : todayAU();
  const holders = sp.get("holders") === "1";
  const overdue = sp.get("overdue") === "1";
  const report = await loadAgeing(ctx.supabase, date);
  const customers = report.customers.filter((c) => (!holders || c.accountHolder) && (!overdue || c.oldestDays > 0));
  const notes = [holders && "Account holders only", overdue && "Customers with overdue invoices only"].filter(Boolean).join(" · ");
  const bytes = await buildAgeingPdf({ asOf: date, customers, totals: sumAgeing(customers), detail: sp.get("detail") === "1", filterNote: notes || undefined });
  return new NextResponse(Buffer.from(bytes), {
    headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="Aged-Receivables-${date}.pdf"` },
  });
}
