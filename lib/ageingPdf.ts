// Aged receivables PDF (jsPDF, landscape A4, text only so it stays crisp).
import { fmtDate, docNo, money } from "@/lib/invoices";
import { BUCKET_LABELS, type Ageing } from "@/lib/statements";
import type { AgeingCustomer } from "@/lib/ageingServer";
import { LOGO_PNG_DATA_URL } from "@/lib/logoData";

const KEYS = ["current", "d1_30", "d31_60", "d61"] as const;
const pct = (n: number, of: number) => (Math.abs(of) > 0.005 ? `${((n / of) * 100).toFixed(1)}%` : "—");

export async function buildAgeingPdf(input: { asOf: string; customers: AgeingCustomer[]; totals: Ageing; detail: boolean; filterNote?: string }): Promise<Uint8Array> {
  const { jsPDF } = await import("jspdf");
  const { customers, totals, detail } = input;
  const doc = new jsPDF({ unit: "mm", format: "a4", orientation: "landscape" });
  const W = 297;
  const H = 210;
  const M = 14;
  const R = W - M;
  let y = M;
  let page = 1;

  const footer = () => {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    doc.setTextColor(130);
    doc.text(`Aged receivables as at ${fmtDate(input.asOf)}`, M, H - 7);
    doc.text(`Page ${page}`, R, H - 7, { align: "right" });
    doc.setTextColor(0);
  };
  const newPage = () => {
    footer();
    doc.addPage();
    page++;
    y = M + 4;
  };

  // Title block
  try {
    doc.addImage(LOGO_PNG_DATA_URL, "PNG", M, M - 5, 40, 20);
  } catch {
    doc.setFont("helvetica", "bold");
    doc.setFontSize(14);
    doc.text("Better Batt Insulation", M, y + 2);
  }
  doc.setFont("helvetica", "bold");
  doc.setFontSize(18);
  doc.text("AGED RECEIVABLES", R, y + 2, { align: "right" });
  doc.setFont("helvetica", "normal");
  doc.setFontSize(10);
  doc.setTextColor(90);
  doc.text(`As at ${fmtDate(input.asOf)} · aged by days past due date · amounts inc GST`, R, y + 8, { align: "right" });
  if (input.filterNote) doc.text(input.filterNote, R, y + 13, { align: "right" });
  doc.setTextColor(0);
  y += 24;

  // Bucket tiles
  const tiles: [string, number][] = [...KEYS.map((k) => [BUCKET_LABELS[k], totals[k]] as [string, number]), ["Total owing", totals.total]];
  const tw = (R - M - 4 * 4) / 5;
  tiles.forEach(([label, v], i) => {
    const x = M + i * (tw + 4);
    doc.setFillColor(i === 3 && v > 0.005 ? 253 : 242, i === 3 && v > 0.005 ? 236 : 240, i === 3 && v > 0.005 ? 236 : 236);
    doc.rect(x, y, tw, 16, "F");
    doc.setFontSize(8.5);
    doc.setTextColor(100);
    doc.text(label.toUpperCase(), x + 3, y + 5);
    doc.setTextColor(0);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(12);
    doc.text(money(v), x + 3, y + 12);
    doc.setFont("helvetica", "normal");
    if (i < 4) {
      doc.setFontSize(8.5);
      doc.setTextColor(100);
      doc.text(pct(v, totals.total), x + tw - 3, y + 12, { align: "right" });
      doc.setTextColor(0);
    }
  });
  y += 24;

  // Summary table
  const c = { name: M + 2, terms: M + 92, cur: M + 150, d30: M + 175, d60: M + 200, d61: M + 225, total: M + 252, oldest: R - 2 };
  const head = () => {
    doc.setFillColor(242, 240, 236);
    doc.rect(M, y - 5, R - M, 8, "F");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8.5);
    doc.text("Customer", c.name, y);
    doc.text("Terms", c.terms, y);
    doc.text("Current", c.cur, y, { align: "right" });
    doc.text("1–30", c.d30, y, { align: "right" });
    doc.text("31–60", c.d60, y, { align: "right" });
    doc.text("61+", c.d61, y, { align: "right" });
    doc.text("Total", c.total, y, { align: "right" });
    doc.text("Oldest", c.oldest, y, { align: "right" });
    doc.setFont("helvetica", "normal");
    y += 7;
  };
  head();
  doc.setFontSize(9);
  if (customers.length === 0) {
    doc.setTextColor(110);
    doc.text("No outstanding balances.", c.name, y);
    doc.setTextColor(0);
    y += 7;
  }
  for (const cu of customers) {
    if (y > H - 20) {
      newPage();
      head();
      doc.setFontSize(9);
    }
    doc.text((doc.splitTextToSize(cu.name, 86) as string[])[0], c.name, y);
    doc.text((doc.splitTextToSize(cu.terms || "—", 54) as string[])[0], c.terms, y);
    const vals: [number, number][] = [[c.cur, cu.ageing.current], [c.d30, cu.ageing.d1_30], [c.d60, cu.ageing.d31_60], [c.d61, cu.ageing.d61]];
    for (const [x, v] of vals) {
      if (x === c.d61 && v > 0.005) doc.setTextColor(180, 30, 30);
      doc.text(Math.abs(v) > 0.005 ? money(v) : "—", x, y, { align: "right" });
      doc.setTextColor(0);
    }
    doc.setFont("helvetica", "bold");
    doc.text(money(cu.ageing.total), c.total, y, { align: "right" });
    doc.setFont("helvetica", "normal");
    doc.text(cu.oldestDays > 0 ? `${cu.oldestDays}d` : "—", c.oldest, y, { align: "right" });
    y += 5.6;
    doc.setDrawColor(228);
    doc.line(M, y - 3.6, R, y - 3.6);
  }
  // totals row
  if (y > H - 26) {
    newPage();
    head();
  }
  doc.setFillColor(242, 240, 236);
  doc.rect(M, y - 4.2, R - M, 13, "F");
  doc.setFont("helvetica", "bold");
  doc.setFontSize(9);
  doc.text(`Total (${customers.length} customer${customers.length === 1 ? "" : "s"})`, c.name, y);
  doc.text(money(totals.current), c.cur, y, { align: "right" });
  doc.text(money(totals.d1_30), c.d30, y, { align: "right" });
  doc.text(money(totals.d31_60), c.d60, y, { align: "right" });
  doc.text(money(totals.d61), c.d61, y, { align: "right" });
  doc.text(money(totals.total), c.total, y, { align: "right" });
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  doc.setTextColor(100);
  y += 5.5;
  doc.text("% of total", c.name, y);
  doc.text(pct(totals.current, totals.total), c.cur, y, { align: "right" });
  doc.text(pct(totals.d1_30, totals.total), c.d30, y, { align: "right" });
  doc.text(pct(totals.d31_60, totals.total), c.d60, y, { align: "right" });
  doc.text(pct(totals.d61, totals.total), c.d61, y, { align: "right" });
  doc.setTextColor(0);
  y += 8;

  // Detail: each customer's open invoices
  if (detail && customers.length) {
    newPage();
    doc.setFont("helvetica", "bold");
    doc.setFontSize(11);
    doc.text("Open invoices by customer", M, y);
    y += 8;
    const d = { inv: M + 2, date: M + 28, due: M + 52, days: M + 88, ref: M + 96, cur: M + 175, d30: M + 200, d60: M + 225, d61: M + 250, bal: R - 2 };
    const dHead = () => {
      doc.setFillColor(242, 240, 236);
      doc.rect(M, y - 5, R - M, 8, "F");
      doc.setFont("helvetica", "bold");
      doc.setFontSize(8.5);
      doc.text("Invoice", d.inv, y);
      doc.text("Date", d.date, y);
      doc.text("Due", d.due, y);
      doc.text("Days", d.days, y, { align: "right" });
      doc.text("PO / details", d.ref, y);
      doc.text("Current", d.cur, y, { align: "right" });
      doc.text("1–30", d.d30, y, { align: "right" });
      doc.text("31–60", d.d60, y, { align: "right" });
      doc.text("61+", d.d61, y, { align: "right" });
      doc.text("Balance", d.bal, y, { align: "right" });
      doc.setFont("helvetica", "normal");
      y += 7;
    };
    dHead();
    for (const cu of customers) {
      if (y > H - 34) {
        newPage();
        dHead();
      }
      doc.setFont("helvetica", "bold");
      doc.setFontSize(9.5);
      doc.text(cu.name, d.inv, y);
      doc.setFont("helvetica", "normal");
      doc.setFontSize(8.5);
      doc.setTextColor(100);
      doc.text([cu.terms, cu.email, cu.phone].filter(Boolean).join(" · "), d.ref, y);
      doc.setTextColor(0);
      y += 5.4;
      doc.setFontSize(8.5);
      for (const r of cu.rows) {
        if (y > H - 20) {
          newPage();
          dHead();
          doc.setFontSize(8.5);
        }
        const col = r.bucket === "current" ? d.cur : r.bucket === "d1_30" ? d.d30 : r.bucket === "d31_60" ? d.d60 : d.d61;
        doc.text(docNo(r.invoice as any), d.inv, y);
        doc.text(fmtDate(r.invoice.invoice_date), d.date, y);
        doc.text(fmtDate(r.due), d.due, y);
        if (r.daysOverdue > 0) doc.setTextColor(180, 30, 30);
        doc.text(r.daysOverdue > 0 ? String(r.daysOverdue) : "—", d.days, y, { align: "right" });
        doc.setTextColor(0);
        doc.text((doc.splitTextToSize(r.invoice.customer_po || r.invoice.description || "", 74) as string[])[0] ?? "", d.ref, y);
        doc.text(money(r.balance), col, y, { align: "right" });
        doc.text(money(r.balance), d.bal, y, { align: "right" });
        y += 4.8;
      }
      // customer subtotal
      doc.setDrawColor(200);
      doc.line(d.ref, y - 3.2, R, y - 3.2);
      doc.setFont("helvetica", "bold");
      doc.text("Subtotal", d.ref, y + 0.6);
      doc.text(money(cu.ageing.current), d.cur, y + 0.6, { align: "right" });
      doc.text(money(cu.ageing.d1_30), d.d30, y + 0.6, { align: "right" });
      doc.text(money(cu.ageing.d31_60), d.d60, y + 0.6, { align: "right" });
      doc.text(money(cu.ageing.d61), d.d61, y + 0.6, { align: "right" });
      doc.text(money(cu.ageing.total), d.bal, y + 0.6, { align: "right" });
      doc.setFont("helvetica", "normal");
      y += 9;
    }
  }

  footer();
  return new Uint8Array(doc.output("arraybuffer") as ArrayBuffer);
}
