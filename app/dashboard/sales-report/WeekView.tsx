"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import type { WeekDetail } from "@/lib/salesReport";

// Literal colours so the PDF matches the screen (the page is always light).
const INK = "#201f1c";
const MUTED = "#6b6760";
const GRID = "#ebe8df";
const BLUE = "#2563eb";
const HEAD = "#fdb930";
// Sales split: fixed order, checked for colour-blind separation. Each segment is also labelled with its name and value.
const SPLIT: Record<string, string> = { Builders: "#2563eb", "Private / retro fit": "#0f8a6e", "Counter sales": "#b1841f" };

const money = (n: number) => n.toLocaleString("en-AU", { style: "currency", currency: "AUD", maximumFractionDigits: 0 });
const money2 = (n: number) => n.toLocaleString("en-AU", { style: "currency", currency: "AUD" });
const short = (n: number) => (Math.abs(n) >= 1000 ? `$${(n / 1000).toFixed(n >= 10000 ? 0 : 1)}k` : `$${Math.round(n)}`);
const dmy = (d: Date) => d.toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric" });
const day = (s: string) => new Date(s + "T00:00:00").toLocaleDateString("en-AU", { weekday: "short", day: "numeric", month: "short" });

/** Line-by-line sales detail for one week ("This week" tab) or one calendar month ("Monthly" tab). */
export default function WeekView({
  d, period = "week", title, range, unfinished, previous,
}: {
  d: WeekDetail;
  period?: "week" | "month";
  title: string;
  range: string;
  unfinished: boolean;
  /** The period before, to compare sales against (e.g. "Oct 2026"). */
  previous?: { label: string; sales: number; count: number };
}) {
  const p = period === "week" ? "this week" : "this month";
  const prevNote = previous ? ` · ${previous.label} ${money(previous.sales)}` : "";
  return (
    <div className="space-y-3" style={{ color: INK }}>
      <div className="flex flex-wrap items-baseline justify-between gap-2 rounded px-3 py-2" style={{ background: BLUE, color: "#fff" }}>
        <h1 className="text-xl font-bold">{title}</h1>
        <span className="text-sm">{range}{unfinished ? ` · ${period} not finished` : ""}</span>
      </div>

      {d.drafts.count > 0 && (
        <p className="rounded px-2 py-1 text-xs font-semibold" style={{ background: "#fde9b8" }}>
          {d.drafts.count} draft invoice{d.drafts.count === 1 ? "" : "s"} dated {p} ({money(d.drafts.ex)} ex GST) not counted yet:{" "}
          {d.drafts.list.map((x, i) => (
            <span key={x.id}>
              {i > 0 && ", "}
              <Link className="underline" href={`/dashboard/invoices/${x.id}`}>INV-{x.number}</Link>
            </span>
          ))}
          . They count once they are issued (Invoices › Draft lists them, including drafts already paid).
        </p>
      )}

      <div className="grid grid-cols-3 gap-2">
        <Tile label="Sales (ex GST)" value={money(d.sales)} sub={`${d.salesCount} invoice${d.salesCount === 1 ? "" : "s"}${prevNote}`} strong />
        <Tile label="Cash sales" value={money(d.cashEx)} sub={`${d.cash.length} sale${d.cash.length === 1 ? "" : "s"}`} />
        <Tile label="Payments received (inc GST)" value={money(d.paymentsTotal)} sub={`${d.payments.length} payment${d.payments.length === 1 ? "" : "s"}`} />
        <Tile label="Quotes created" value={String(d.quotes.length)} sub={`${money(d.quotesEx)} value`} />
        <Tile label="Quotes accepted" value={String(d.accepted.length)} sub={`${money(d.acceptedEx)} value`} />
        <Tile label="Jobs completed" value={String(d.jobs.length)} sub={`${d.privateJobs} private · ${d.jobs.length - d.privateJobs} builder`} />
      </div>

      <div className="grid grid-cols-[3fr_2fr] gap-2">
        <Card title="Sales by day" hint={period === "month" ? "Ex GST · hover a day for its total" : "Ex GST"}>
          <DayChart days={d.days} />
        </Card>
        <Card title="Where the sales came from" hint="Ex GST">
          <Split rows={d.split} total={d.sales} empty={`No sales ${p}.`} />
        </Card>
      </div>

      <Section title="Invoices issued" right={`${d.invoices.length} · ${money2(d.sales)} ex GST`} empty={`No invoices issued ${p}.`} rows={d.invoices.length}
        head={["Invoice", "Date", "Customer", "Type", "Sales", "Ex GST", "Inc GST"]} right_cols={[5, 6]}
        foot={["Total", "", "", "", "", money2(d.sales), money2(d.invoices.reduce((s, i) => s + i.total, 0))]}>
        {d.invoices.map((i) => (
          <tr key={i.id}>
            <Td><Link className="text-accent hover:underline" href={`/dashboard/invoices/${i.id}`}>INV-{i.number}</Link></Td>
            <Td>{day(i.date)}</Td>
            <Td>{i.customer}</Td>
            <Td>{i.kind}</Td>
            <Td>{i.group}</Td>
            <Td right>{money2(i.ex)}</Td>
            <Td right>{money2(i.total)}</Td>
          </tr>
        ))}
      </Section>

      <Section title="Cash sales" note="Stock sold on invoices, leaving out deliveries to jobs that have a work order." right={`${d.cash.length} · ${money2(d.cashEx)} ex GST`}
        empty={`No cash sales ${p}.`} rows={d.cash.length} head={["Invoice", "Date", "Customer", "Items", "Ex GST"]} right_cols={[4]}
        foot={["Total", "", "", "", money2(d.cashEx)]}>
        {d.cash.map((r) => (
          <tr key={r.id}>
            <Td><Link className="text-accent hover:underline" href={`/dashboard/invoices/${r.id}`}>INV-{r.number}</Link></Td>
            <Td>{day(r.date)}</Td>
            <Td>{r.customer}</Td>
            <Td>{r.items.join("; ")}</Td>
            <Td right>{money2(r.ex)}</Td>
          </tr>
        ))}
      </Section>

      <Section title="Quotes created" note="New quotes only (revised quotes such as Q1125-A are not counted again)." right={`${d.quotes.length} · ${money2(d.quotesEx)} ex GST`}
        empty={`No quotes created ${p}.`} rows={d.quotes.length} head={["Quote", "Date", "Customer", "Site", "Outcome", "Ex GST"]} right_cols={[5]}
        foot={["Total", "", "", "", "", money2(d.quotesEx)]}>
        {d.quotes.map((q) => (
          <tr key={q.id}>
            <Td><Link className="text-accent hover:underline" href={`/dashboard/quotes/${q.id}`}>{q.number}</Link></Td>
            <Td>{day(q.date)}</Td>
            <Td>{q.customer}</Td>
            <Td>{q.site || "—"}</Td>
            <Td>{q.outcome}</Td>
            <Td right>{money2(q.ex)}</Td>
          </tr>
        ))}
      </Section>

      <Section title="Quotes accepted" note={`Quotes the customer accepted ${p} (whenever the quote was written).`} right={`${d.accepted.length} · ${money2(d.acceptedEx)} ex GST`}
        empty={`No quotes accepted ${p}.`} rows={d.accepted.length} head={["Quote", "Accepted", "Customer", "Site", "Ex GST"]} right_cols={[4]}
        foot={["Total", "", "", "", money2(d.acceptedEx)]}>
        {d.accepted.map((q) => (
          <tr key={q.id}>
            <Td><Link className="text-accent hover:underline" href={`/dashboard/quotes/${q.id}`}>{q.number}</Link></Td>
            <Td>{day(q.date)}</Td>
            <Td>{q.customer}</Td>
            <Td>{q.site || "—"}</Td>
            <Td right>{money2(q.ex)}</Td>
          </tr>
        ))}
      </Section>

      <Section title="Jobs completed" note={`Work orders marked complete ${p}, with the quote value ex GST.`} right={`${d.jobs.length} · ${money2(d.jobsEx)}`}
        empty={`No jobs completed ${p}.`} rows={d.jobs.length} head={["Work order", "Completed", "Customer", "Site", "Contractor", "Quote value"]} right_cols={[5]}
        foot={["Total", "", "", "", "", money2(d.jobsEx)]}>
        {d.jobs.map((j) => (
          <tr key={j.id}>
            <Td><Link className="text-accent hover:underline" href={`/dashboard/work-orders/${j.id}`}>{j.number}</Link></Td>
            <Td>{day(j.date)}</Td>
            <Td>{j.customer}{j.builder ? "" : " (private)"}</Td>
            <Td>{j.site}</Td>
            <Td>{j.contractor}</Td>
            <Td right>{money2(j.ex)}</Td>
          </tr>
        ))}
      </Section>

      <Section title="Payments received" right={`${d.payments.length} · ${money2(d.paymentsTotal)} inc GST`} empty={`No payments recorded ${p}.`} rows={d.payments.length}
        head={["Date", "Invoice", "Customer", "Amount"]} right_cols={[3]} foot={["Total", "", "", money2(d.paymentsTotal)]}>
        {d.payments.map((p, i) => (
          <tr key={i}>
            <Td>{day(p.date)}</Td>
            <Td><Link className="text-accent hover:underline" href={`/dashboard/invoices/${p.invoiceId}`}>INV-{p.number}</Link></Td>
            <Td>{p.customer}</Td>
            <Td right>{money2(p.amount)}</Td>
          </tr>
        ))}
      </Section>
    </div>
  );
}

/* ---------- pieces ---------- */

function Tile({ label, value, sub, strong }: { label: string; value: string; sub: string; strong?: boolean }) {
  return (
    <div className="rounded px-3 py-2" style={{ background: strong ? "#f2a900" : HEAD }}>
      <span className="block text-sm font-semibold">{label}</span>
      <b className="block text-2xl tabular-nums">{value}</b>
      <span className="block text-xs">{sub}</span>
    </div>
  );
}

function Card({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <section className="rounded border bg-white p-3" style={{ borderColor: GRID }}>
      <div className="mb-1 flex items-baseline justify-between gap-2">
        <h2 className="font-semibold">{title}</h2>
        {hint && <span className="text-xs" style={{ color: MUTED }}>{hint}</span>}
      </div>
      {children}
    </section>
  );
}

function Td({ children, right }: { children: ReactNode; right?: boolean }) {
  return <td className={`border-t px-2 py-1 align-top ${right ? "text-right tabular-nums" : ""}`} style={{ borderColor: GRID }}>{children}</td>;
}

function Section({
  title, note, right, head, right_cols, foot, rows, empty, children,
}: {
  title: string; note?: string; right: string; head: string[]; right_cols: number[]; foot: string[]; rows: number; empty: string; children: ReactNode;
}) {
  return (
    <section className="rounded border bg-white p-3" style={{ borderColor: GRID }}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-semibold">{title}</h2>
        <span className="text-sm tabular-nums">{right}</span>
      </div>
      {note && <p className="text-xs" style={{ color: MUTED }}>{note}</p>}
      {rows === 0 ? (
        <p className="mt-1 text-sm" style={{ color: MUTED }}>{empty}</p>
      ) : (
        <table className="mt-1 w-full text-sm">
          <thead>
            <tr>
              {head.map((h, i) => (
                <th key={i} className={`px-2 py-1 text-xs font-semibold uppercase ${right_cols.includes(i) ? "text-right" : "text-left"}`} style={{ color: MUTED, background: "#f4f3ef" }}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>{children}</tbody>
          <tfoot>
            <tr>
              {foot.map((f, i) => (
                <td key={i} className={`border-t-2 px-2 py-1 font-bold ${right_cols.includes(i) ? "text-right tabular-nums" : ""}`} style={{ borderColor: INK }}>{f}</td>
              ))}
            </tr>
          </tfoot>
        </table>
      )}
    </section>
  );
}

function DayChart({ days }: { days: WeekDetail["days"] }) {
  // A week shows every value under its day; a month (up to 31 bars) labels only the best day, the rest are on hover.
  const many = days.length > 7;
  const W = 460, H = many ? 170 : 180, L = 8, R = 8, T = 20, B = many ? 20 : 34;
  const max = Math.max(...days.map((x) => x.sales), 1);
  const step = (W - L - R) / days.length;
  const bw = step * (many ? 0.7 : 0.56);
  const rad = many ? 2 : 4;
  const y = (v: number) => T + (H - T - B) * (1 - Math.max(0, v) / max);
  const best = days.reduce<typeof days[number] | null>((a, x) => (x.sales > 0 && (!a || x.sales > a.sales) ? x : a), null);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="block h-auto w-full" role="img" aria-label={many ? "Sales by day of the month" : "Sales by day of the week"}>
      <line x1={L} x2={W - R} y1={y(0)} y2={y(0)} stroke={GRID} />
      {days.map((x, i) => {
        const cx = L + step * (i + 0.5);
        const h = Math.max(0, y(0) - y(x.sales));
        const tip = `${new Date(x.date + "T00:00:00").toLocaleDateString("en-AU", { weekday: "short", day: "numeric", month: "short" })}: ${money(x.sales)}, ${x.count} invoice${x.count === 1 ? "" : "s"}`;
        return (
          <g key={x.date}>
            {many && x.weekend && <rect x={cx - step / 2} y={T} width={step} height={y(0) - T} fill="#f4f3ef" />}
            {h > 0 && (
              <path
                d={`M${cx - bw / 2},${y(0)} V${y(x.sales) + Math.min(rad, h)} Q${cx - bw / 2},${y(x.sales)} ${cx - bw / 2 + Math.min(rad, h)},${y(x.sales)} H${cx + bw / 2 - Math.min(rad, h)} Q${cx + bw / 2},${y(x.sales)} ${cx + bw / 2},${y(x.sales) + Math.min(rad, h)} V${y(0)} Z`}
                fill={BLUE}
              />
            )}
            <rect x={cx - step / 2} y={T} width={step} height={H - T} fill="transparent"><title>{tip}</title></rect>
            {(!many || x === best) && (
              <text x={cx} y={y(x.sales) - 6} textAnchor="middle" fontSize="11" fill={INK} pointerEvents="none">{x.sales ? short(x.sales) : "—"}</text>
            )}
            <text x={cx} y={many ? H - 6 : H - 18} textAnchor="middle" fontSize={many ? 9 : 11} fill={MUTED} pointerEvents="none">{x.label}</text>
            {!many && <text x={cx} y={H - 4} textAnchor="middle" fontSize="10" fill={MUTED}>{x.count ? `${x.count} inv` : ""}</text>}
          </g>
        );
      })}
    </svg>
  );
}

function Split({ rows, total, empty }: { rows: WeekDetail["split"]; total: number; empty: string }) {
  if (total <= 0) return <p className="text-sm" style={{ color: MUTED }}>{empty}</p>;
  return (
    <div>
      <div className="flex h-5 gap-[2px] overflow-hidden rounded">
        {rows.filter((r) => r.ex > 0).map((r) => (
          <span key={r.group} title={`${r.group}: ${money(r.ex)}`} style={{ width: `${(r.ex / total) * 100}%`, background: SPLIT[r.group] }} />
        ))}
      </div>
      <div className="mt-3 space-y-1.5 text-sm">
        {rows.map((r) => (
          <div key={r.group} className="flex items-center justify-between gap-2">
            <span><i className="mr-1.5 inline-block h-2.5 w-2.5 rounded-sm align-[-1px]" style={{ background: SPLIT[r.group] }} />{r.group}</span>
            <span className="tabular-nums">{money(r.ex)} · {total > 0 ? Math.round((Math.max(0, r.ex) / total) * 100) : 0}% · {r.count} inv</span>
          </div>
        ))}
      </div>
      <p className="mt-2 text-xs" style={{ color: MUTED }}>Counter sales are invoices raised without a quote. Builders and private are invoices on quoted jobs, by the customer's type.</p>
    </div>
  );
}
