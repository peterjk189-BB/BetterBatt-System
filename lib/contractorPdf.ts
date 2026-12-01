// Builds the contractor payment statement PDF (one contractor, one page-set).
// Drawn directly with jsPDF (no screenshotting) so text stays crisp and the
// table paginates cleanly.

export type ContractorPdfRow = {
  woNumber: string;
  date: string | null; // YYYY-MM-DD — latest task date on that work order
  address: string;
  exGst: number;
};

export type ContractorPdfInput = {
  contractorName: string;
  gstRegistered: boolean;
  rows: ContractorPdfRow[];
  /** From a pay run: its payment date (shown instead of the pay week). */
  payDate?: string | null;
  /** The pay run has been marked paid: totals read "paid" rather than "due". */
  paid?: boolean;
};

const money = (n: number) => n.toLocaleString("en-AU", { style: "currency", currency: "AUD" });

function parseDay(d: string): Date {
  return new Date(`${d}T00:00:00`);
}

function mondayOf(d: Date): Date {
  const x = new Date(d);
  const dow = (x.getDay() + 6) % 7; // Mon=0
  x.setDate(x.getDate() - dow);
  x.setHours(0, 0, 0, 0);
  return x;
}

function isoWeek(d: Date): number {
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const day = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
  return Math.ceil(((t.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
}

const dShort = (d: Date) => d.toLocaleDateString("en-AU", { day: "numeric", month: "short" });
const dFull = (d: Date) => d.toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric" });

/** Pay week derived from the work dates (Mon–Sun). Spans several weeks if the lines do. */
export function payWeek(dates: (string | null)[]): { label: string; range: string } {
  const valid = dates.filter((d): d is string => !!d).sort();
  if (valid.length === 0) return { label: "—", range: "No work dates" };
  const first = mondayOf(parseDay(valid[0]));
  const lastMon = mondayOf(parseDay(valid[valid.length - 1]));
  const lastSun = new Date(lastMon);
  lastSun.setDate(lastSun.getDate() + 6);
  const w1 = isoWeek(first);
  const w2 = isoWeek(lastMon);
  return {
    label: w1 === w2 && first.getTime() === lastMon.getTime() ? `Week ${w1}` : `Weeks ${w1}–${w2}`,
    range: `${dShort(first)} – ${dFull(lastSun)}`,
  };
}

export async function downloadContractorPdf(input: ContractorPdfInput) {
  const { jsPDF } = await import("jspdf");
  const doc = new jsPDF({ unit: "mm", format: "a4" });
  const week = drawStatement(doc, input, 1);
  const safeName = input.contractorName.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "");
  doc.save(`Contractor-Payment-${safeName}-${input.payDate ? `pay-run-${input.payDate}` : week.label.replace(/\s+/g, "")}.pdf`);
}

/** Several contractors' statements in one PDF (each starts on a new page), e.g. a whole pay run.
 *  With `cover`, a first page lists every contractor's totals. */
export async function downloadContractorStatements(inputs: ContractorPdfInput[], filename: string, cover?: { title: string; subtitle: string }) {
  if (inputs.length === 0) return;
  const { jsPDF } = await import("jspdf");
  const doc = new jsPDF({ unit: "mm", format: "a4" });
  if (cover) drawCover(doc, inputs, cover);
  inputs.forEach((input, i) => {
    if (i > 0 || cover) doc.addPage();
    drawStatement(doc, input, doc.getNumberOfPages());
  });
  doc.save(filename);
}

// Summary page: one row per contractor with work orders, ex GST, GST and total, then grand totals.
function drawCover(doc: any, inputs: ContractorPdfInput[], cover: { title: string; subtitle: string }) {
  const L = 14;
  const R = 196;
  doc.setFillColor(20, 20, 19);
  doc.roundedRect(L, 14, R - L, 26, 2.5, 2.5, "F");
  doc.setTextColor(255, 255, 255);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(16);
  doc.text("Better Batt Insulation", L + 6, 25);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  doc.setTextColor(201, 198, 191);
  doc.text("Contractor payments — summary", L + 6, 31);
  doc.setTextColor(255, 255, 255);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(12);
  doc.text(doc.splitTextToSize(cover.title, 90)[0], R - 6, 26, { align: "right" });
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  doc.setTextColor(201, 198, 191);
  doc.text(doc.splitTextToSize(cover.subtitle, 90)[0], R - 6, 33, { align: "right" });

  const cName = L + 2;
  const cWo = 104;
  const cEx = 134;
  const cGst = 162;
  const cTot = R - 2;
  let y = 54;
  const head = () => {
    doc.setFillColor(246, 245, 242);
    doc.roundedRect(L, y - 5, R - L, 8, 1.5, 1.5, "F");
    doc.setTextColor(107, 104, 98);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(7);
    doc.text("CONTRACTOR", cName, y);
    doc.text("WORK ORDERS", cWo, y, { align: "right" });
    doc.text("EX GST", cEx, y, { align: "right" });
    doc.text("GST", cGst, y, { align: "right" });
    doc.text("TOTAL", cTot, y, { align: "right" });
    y += 8;
  };
  head();
  let tEx = 0;
  let tGst = 0;
  let tWo = 0;
  for (const input of inputs) {
    if (y > 262) {
      doc.addPage();
      y = 20;
      head();
    }
    const ex = input.rows.reduce((t, r) => t + r.exGst, 0);
    const gst = input.gstRegistered ? ex * 0.1 : 0;
    const wos = new Set(input.rows.map((r) => r.woNumber)).size;
    tEx += ex;
    tGst += gst;
    tWo += wos;
    doc.setTextColor(20, 20, 19);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(9.5);
    doc.text(doc.splitTextToSize(input.contractorName, 80)[0], cName, y);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.5);
    doc.setTextColor(107, 104, 98);
    doc.text(input.gstRegistered ? "GST registered" : "Not registered for GST", cName, y + 4);
    doc.setFontSize(9.5);
    doc.setTextColor(20, 20, 19);
    doc.text(String(wos), cWo, y, { align: "right" });
    doc.text(money(ex), cEx, y, { align: "right" });
    doc.text(money(gst), cGst, y, { align: "right" });
    doc.setFont("helvetica", "bold");
    doc.text(money(ex + gst), cTot, y, { align: "right" });
    doc.setDrawColor(236, 233, 227);
    doc.line(L, y + 7, R, y + 7);
    y += 12;
  }
  if (y > 255) {
    doc.addPage();
    y = 20;
  }
  doc.setFillColor(20, 20, 19);
  doc.roundedRect(L, y - 4, R - L, 11, 2, 2, "F");
  doc.setTextColor(255, 255, 255);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(10);
  doc.text(`Total · ${inputs.length} contractor${inputs.length === 1 ? "" : "s"}`, cName, y + 3);
  doc.text(String(tWo), cWo, y + 3, { align: "right" });
  doc.text(money(tEx), cEx, y + 3, { align: "right" });
  doc.text(money(tGst), cGst, y + 3, { align: "right" });
  doc.text(money(tEx + tGst), cTot, y + 3, { align: "right" });
  y += 16;
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  doc.setTextColor(107, 104, 98);
  doc.text("Each contractor's statement follows on the next pages.", L, y);
  const last = doc.getNumberOfPages();
  for (let p = 1; p <= last; p++) {
    doc.setPage(p);
    doc.setDrawColor(236, 233, 227);
    doc.line(L, 281, R, 281);
    doc.setFontSize(8);
    doc.setTextColor(107, 104, 98);
    doc.text("Better Batt Insulation · betterbattinsulation.com.au", L, 286);
    doc.text(`Summary ${p} of ${last}`, R, 286, { align: "right" });
  }
  doc.setPage(last);
}

// Draws one contractor's statement starting on page `startPage` (the current last page) and numbers its pages.
function drawStatement(doc: any, input: ContractorPdfInput, startPage: number) {
  const L = 14;
  const R = 196;
  const rows = [...input.rows].sort((a, b) => (a.date || "").localeCompare(b.date || ""));
  const exGst = rows.reduce((s, r) => s + r.exGst, 0);
  const gst = input.gstRegistered ? exGst * 0.1 : 0;
  const total = exGst + gst;
  const week = payWeek(rows.map((r) => r.date));
  const today = new Date();
  const payDate = input.payDate ? parseDay(input.payDate) : null;
  // In a pay run the header shows the pay date; the work dates still show in the info boxes.
  const head = payDate ? { kicker: "PAY DATE", label: dFull(payDate), range: `Work done ${week.range}` } : { kicker: "PAY WEEK", label: week.label, range: week.range };
  const due = input.paid ? "paid" : "due";

  // Header band
  doc.setFillColor(20, 20, 19);
  doc.roundedRect(L, 14, R - L, 26, 2.5, 2.5, "F");
  doc.setTextColor(255, 255, 255);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(16);
  doc.text("Better Batt Insulation", L + 6, 25);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  doc.setTextColor(201, 198, 191);
  doc.text("Contractor Payment Statement", L + 6, 31);
  doc.setFontSize(7.5);
  doc.text(head.kicker, R - 6, 21, { align: "right" });
  doc.setTextColor(255, 255, 255);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(14);
  doc.text(head.label, R - 6, 28, { align: "right" });
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  doc.setTextColor(201, 198, 191);
  doc.text(head.range, R - 6, 34, { align: "right" });

  // Info boxes
  const boxW = (R - L - 8) / 3;
  const boxes: [string, string, string][] = [
    ["CONTRACTOR", input.contractorName, input.gstRegistered ? "GST registered" : "Not registered for GST"],
    ["STATEMENT DATE", dFull(today), `${new Set(rows.map((r) => r.woNumber)).size} work order(s)`],
    ["WORK DONE", week.label, week.range],
  ];
  boxes.forEach(([label, big, small], i) => {
    const x = L + i * (boxW + 4);
    doc.setFillColor(246, 245, 242);
    doc.roundedRect(x, 46, boxW, 18, 2, 2, "F");
    doc.setTextColor(107, 104, 98);
    doc.setFontSize(7);
    doc.text(label, x + 3, 51);
    doc.setTextColor(20, 20, 19);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(10);
    doc.text(doc.splitTextToSize(big, boxW - 6)[0], x + 3, 57);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    doc.setTextColor(85, 82, 76);
    doc.text(doc.splitTextToSize(small, boxW - 6)[0], x + 3, 61.5);
  });

  // Table
  const cWo = L + 2;
  const cDate = 40;
  const cAddr = 66;
  const cEx = 140;
  const cGst = 166;
  const cTot = R - 2;
  let y = 72;

  const tableHead = () => {
    doc.setFillColor(246, 245, 242);
    doc.roundedRect(L, y - 5, R - L, 8, 1.5, 1.5, "F");
    doc.setTextColor(107, 104, 98);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(7);
    doc.text("WORK ORDER", cWo, y);
    doc.text("DATE", cDate, y);
    doc.text("JOB ADDRESS", cAddr, y);
    doc.text("EX GST", cEx, y, { align: "right" });
    doc.text("GST", cGst, y, { align: "right" });
    doc.text("TOTAL", cTot, y, { align: "right" });
    y += 7;
  };
  tableHead();

  for (const r of rows) {
    const addrLines: string[] = doc.splitTextToSize(r.address || "—", 70);
    const h = Math.max(9, addrLines.length * 4.4 + 4);
    if (y + h > 262) {
      doc.addPage();
      y = 20;
      tableHead();
    }
    const rGst = input.gstRegistered ? r.exGst * 0.1 : 0;
    doc.setTextColor(20, 20, 19);
    doc.setFontSize(9);
    doc.setFont("helvetica", "bold");
    doc.text(r.woNumber, cWo, y);
    doc.setFont("helvetica", "normal");
    doc.text(r.date ? dFull(parseDay(r.date)) : "—", cDate, y);
    doc.text(addrLines, cAddr, y);
    doc.text(money(r.exGst), cEx, y, { align: "right" });
    doc.text(money(rGst), cGst, y, { align: "right" });
    doc.setFont("helvetica", "bold");
    doc.text(money(r.exGst + rGst), cTot, y, { align: "right" });
    doc.setDrawColor(236, 233, 227);
    doc.line(L, y + h - 5.5, R, y + h - 5.5);
    y += h;
  }

  // Totals
  if (y + 36 > 280) {
    doc.addPage();
    y = 20;
  }
  y += 4;
  const tx = R - 80;
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9.5);
  doc.setTextColor(85, 82, 76);
  doc.text(`Total ${due} ex GST`, tx, y);
  doc.setTextColor(20, 20, 19);
  doc.setFont("helvetica", "bold");
  doc.text(money(exGst), R, y, { align: "right" });
  y += 6;
  doc.setFont("helvetica", "normal");
  doc.setTextColor(85, 82, 76);
  doc.text(input.gstRegistered ? "GST (10%)" : "GST (not registered)", tx, y);
  doc.setTextColor(20, 20, 19);
  doc.setFont("helvetica", "bold");
  doc.text(money(gst), R, y, { align: "right" });
  y += 4;
  doc.setFillColor(20, 20, 19);
  doc.roundedRect(tx - 4, y, R - tx + 4, 12, 2, 2, "F");
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(10);
  doc.text(input.gstRegistered ? `Total ${due} inc GST` : input.paid ? "Total paid" : "Total payable", tx, y + 7.5);
  doc.setFontSize(13);
  doc.text(money(total), R - 3, y + 8, { align: "right" });

  // Footer on every page of this statement
  const last = doc.getNumberOfPages();
  const pages = last - startPage + 1;
  for (let p = 1; p <= pages; p++) {
    doc.setPage(startPage + p - 1);
    doc.setDrawColor(236, 233, 227);
    doc.line(L, 281, R, 281);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    doc.setTextColor(107, 104, 98);
    doc.text("Better Batt Insulation · betterbattinsulation.com.au", L, 286);
    doc.text(`Page ${p} of ${pages}`, R, 286, { align: "right" });
  }
  doc.setPage(last);
  return week;
}
