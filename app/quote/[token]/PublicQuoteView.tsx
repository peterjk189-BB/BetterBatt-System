"use client";

import { supplyInstallCharge, lineLabel } from "@/lib/contractPricing";
import { supplyPackPrice } from "@/lib/priceTiers";
import { useState } from "react";
import { optionTitle, usedOptionKeys } from "@/lib/quoteOptions";
import { pricedPart } from "@/lib/frozenPrices";

type Line = {
  part_id: string | null;
  qty_m2: number;
  note: string | null;
  option_key?: string | null;
  contract_rate?: number | null;
  contract_description?: string | null;
  parts: {
    name: string;
    coverage_m2: number;
    supply_charge_per_pack: number;
    price_retail?: number | null;
    price_trade?: number | null;
    price_regency?: number | null;
    supply_install_rate_per_m2: number;
  } | null;
};

type Project = {
  id: string;
  quote_number: number;
  revision_letter?: string | null;
  outcome?: string | null;
  job_type: string;
  lot_no: string | null;
  address: string | null;
  suburb: string | null;
  entry_date: string;
  notes: string | null;
  quote_markup: number;
  show_qty_on_quote: boolean;
  show_prices_on_quote?: boolean;
  price_tier?: string | null;
  contact_name: string | null;
  contact_phone: string | null;
  contact_email: string | null;
  accepted_at: string | null;
  accepted_name: string | null;
  option_titles?: Record<string, string> | null;
  option_accepted?: string[] | null;
  option_adjust?: Record<string, number> | null;
  customers: { name: string; discount_pct: number | null } | null;
};

function fmtCurrency(n: number) {
  return n.toLocaleString("en-AU", { style: "currency", currency: "AUD" });
}

export default function PublicQuoteView({
  project,
  lines,
  termsAndConditions,
  token,
  newerToken,
}: {
  project: Project;
  lines: Line[];
  termsAndConditions?: string;
  token: string;
  newerToken?: string | null;
}) {
  const superseded = project.outcome === "Superseded";
  const showPrices = !!project.show_prices_on_quote;
  // Line notes sit in their own column to the right of the product, so each item is a single row.
  const hasNotes = lines.some((l) => !!(l as any).note);
  const colCount = 1 + (hasNotes ? 1 : 0) + (project.show_qty_on_quote ? 1 : 0) + (showPrices ? 1 : 0);
  const qtyW = project.show_qty_on_quote ? 14 : 0;
  const priceW = showPrices ? 16 : 0;
  const restW = 100 - qtyW - priceW;
  const prodW = hasNotes ? Math.round(restW * 0.5) : restW;
  const noteW = hasNotes ? restW - prodW : 0;
  const colGroup = (
    <colgroup>
      <col style={{ width: `${prodW}%` }} />
      {hasNotes && <col style={{ width: `${noteW}%` }} className={"hidden sm:table-column"} />}
      {project.show_qty_on_quote && <col style={{ width: `${qtyW}%` }} />}
      {showPrices && <col style={{ width: `${priceW}%` }} />}
    </colgroup>
  );
  const [name, setName] = useState("");
  const [agreed, setAgreed] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [acceptedNow, setAcceptedNow] = useState<{ accepted_at: string; accepted_name: string } | null>(null);

  const isSupplyOnly = project.job_type === "SUPPLY ONLY";
  const isDeliveryItem = (itemName: string | undefined) => /delivery/i.test(itemName || "");

  const computed = lines.map((l) => {
    const part = pricedPart(l.parts, l as any);
    if (!part) return { ...l, packs: 0, charge: 0, isDelivery: false };
    const packs = part.coverage_m2 > 0 ? Math.ceil(l.qty_m2 / part.coverage_m2) : 0;
    const charge = isSupplyOnly ? packs * supplyPackPrice(part, project.price_tier) : supplyInstallCharge(l.qty_m2, part, l.contract_rate);
    return { ...l, packs, charge, isDelivery: isDeliveryItem(part.name) };
  });

  const customerDiscountPct = project.customers?.discount_pct || 0;
  const mainComputed = computed.filter((l) => !l.option_key);
  const optionKeys = usedOptionKeys(lines, project.option_titles);
  const optionData = optionKeys.map((k) => {
    const ls = computed.filter((l) => l.option_key === k);
    const sub = ls.reduce((a, l) => a + l.charge, 0) * (1 - customerDiscountPct / 100) + Number(project.option_adjust?.[k] || 0);
    return { key: k, lines: ls, sub, gst: sub * 0.1, total: sub * 1.1 };
  });
  const chargeBeforeMarkup = mainComputed.reduce((s, l) => s + l.charge, 0);
  const customerDiscountTotal = Math.round(chargeBeforeMarkup * (customerDiscountPct / 100) * 100) / 100;
  const subtotal = chargeBeforeMarkup - customerDiscountTotal + Number(project.quote_markup || 0);
  const gst = subtotal * 0.1;
  const total = subtotal + gst;
  const [picked, setPicked] = useState<string[]>([]);
  const alreadyAccepted = project.option_accepted ?? [];
  const pickedSub = optionData.filter((o) => picked.includes(o.key)).reduce((a, o) => a + o.sub, 0);
  const payable = total + pickedSub * 1.1;

  // Supply only lines entered by quantity (migration 0128) show "12 packs" / "4 rolls"; everything else shows m².
  const qtyText = (l: (typeof computed)[number]) => {
    const n = Number(l.packs) || 0;
    if (isSupplyOnly && (l as any).qty_packs != null && n > 0) {
      const u = String((l as any).parts?.pack_unit || "pack").trim().toLowerCase();
      return `${n} ${n === 1 ? u : u.endsWith("s") ? u : u === "box" ? "boxes" : u + "s"}`;
    }
    return `${l.qty_m2} m²`;
  };

  const renderRows = (list: typeof computed) =>
    list.map((l, i) => (
      <tr key={i} className="border-b border-gray-300 align-top">
        <td className="px-2.5 py-1.5">
          {lineLabel(l)}
          {l.note && <div className="mt-0.5 text-xs italic text-[#6b6862] sm:hidden">{l.note}</div>}
        </td>
        {hasNotes && <td className="hidden px-2.5 py-1.5 text-xs italic text-[#6b6862] sm:table-cell">{l.note}</td>}
        {project.show_qty_on_quote && <td className="px-2.5 py-1.5 text-right">{l.isDelivery ? l.qty_m2 : qtyText(l)}</td>}
        {showPrices && <td className="px-2.5 py-1.5 text-right font-medium">{l.isDelivery ? "" : fmtCurrency(l.charge)}</td>}
      </tr>
    ));

  const accepted = acceptedNow || (project.accepted_at ? { accepted_at: project.accepted_at, accepted_name: project.accepted_name || "" } : null);

  async function submitAccept() {
    if (!name.trim()) {
      setError("Please enter your full name.");
      return;
    }
    if (!agreed) {
      setError("Please tick the box to confirm you accept this quote.");
      return;
    }
    setSubmitting(true);
    setError("");
    try {
      const res = await fetch("/api/quote-accept", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, name: name.trim(), options: picked }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Something went wrong. Please try again.");
        return;
      }
      setAcceptedNow({ accepted_at: data.accepted_at, accepted_name: name.trim() });
    } catch {
      setError("Something went wrong. Please try again.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen bg-[#f2f0ec] px-4 py-8">
      <style>{`
        /* Printing: keep the dark header bar, grey boxes and white header text even when the browser's
           "Background graphics" option is off (otherwise the white text vanishes and the header looks blank). */
        @media print {
          @page { size: A4; margin: 10mm; }
          html, body { background: #fff !important; }
          * { -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; color-adjust: exact !important; }
          .min-h-screen { min-height: 0 !important; background: #fff !important; padding: 0 !important; }
          .quote-paper { border: none !important; border-radius: 0 !important; max-width: none !important; padding: 0 !important; box-shadow: none !important; }
          .quote-paper tr, .quote-paper .rounded-lg { break-inside: avoid; page-break-inside: avoid; }
          .quote-paper button, .quote-paper input { display: none !important; }
          .print\\:hidden { display: none !important; }
        }
      `}</style>
      <div className="mx-auto mb-3 flex max-w-3xl justify-end print:hidden">
        <button
          type="button"
          onClick={() => window.print()}
          className="rounded-lg border border-[#d8d4ca] bg-white px-4 py-2 text-sm font-semibold text-[#201f1c] shadow-sm hover:border-[#e8a50c]"
        >
          Print / Save as PDF
        </button>
      </div>
      {superseded && (
        <div className="mx-auto mb-3 max-w-3xl rounded-lg border px-4 py-3 text-sm print:hidden" style={{ background: "#fff4d6", borderColor: "#e8a50c", color: "#5a3d00" }}>
          <strong>This quote has been updated.</strong> The prices below are no longer current.{" "}
          {newerToken ? (
            <a href={`/quote/${newerToken}`} style={{ color: "#5a3d00", fontWeight: 700, textDecoration: "underline" }}>
              View the latest version
            </a>
          ) : (
            "Please contact us for the latest version."
          )}
        </div>
      )}
      <div className="quote-paper mx-auto max-w-3xl rounded-xl border border-[#e4e1da] bg-white p-6 text-[#201f1c] sm:p-10">
        <div className="flex items-center justify-between gap-4 rounded-2xl bg-[#141413] px-6 py-5">
          <div className="flex items-center gap-3.5">
            <div className="flex items-center rounded-lg bg-white px-2.5 py-1.5">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="/logo.png"
                alt="Better Batt Insulation"
                className="h-9 w-auto object-contain"
                onError={(e) => {
                  (e.currentTarget as HTMLImageElement).style.display = "none";
                }}
              />
            </div>
            <div>
              <div className="text-xl font-extrabold text-white">Better Batt Insulation</div>
              <div className="mt-0.5 text-[11px] text-gray-300">{isSupplyOnly ? "Insulation supply only" : "Insulation supply & install"}</div>
            </div>
          </div>
          <div className="text-right">
            <div className="text-[10px] uppercase tracking-wider text-gray-300">Quote</div>
            <div className="text-2xl font-extrabold text-white">Q{project.quote_number}{project.revision_letter ? `-${project.revision_letter}` : ""}</div>
          </div>
        </div>

        {!accepted && !superseded && (
          <a href="#accept-quote" className="mt-4 flex items-center justify-between gap-3 rounded-xl bg-accent px-5 py-3 text-sm font-semibold text-white print:hidden">
            <span>Happy with this quote? Accept it online: type your name and tick the box at the bottom.</span>
            <span className="shrink-0 rounded-lg bg-white/20 px-3 py-1.5">Accept quote ↓</span>
          </a>
        )}

        <div className="mt-4 grid grid-cols-1 gap-3 text-sm sm:grid-cols-3">
          <div className="rounded-lg bg-[#f6f5f2] px-3.5 py-3">
            <div className="text-[9px] uppercase tracking-wider text-[#8c887f]">Customer</div>
            <div className="mt-0.5 text-[13px] font-bold">{project.customers?.name || "—"}</div>
            {(project.contact_name || project.contact_phone) && (
              <div className="mt-0.5 text-xs text-[#6b6862]">
                {[project.contact_name, project.contact_phone].filter(Boolean).join(" · ")}
              </div>
            )}
          </div>
          <div className="rounded-lg bg-[#f6f5f2] px-3.5 py-3">
            <div className="text-[9px] uppercase tracking-wider text-[#8c887f]">Date</div>
            <div className="mt-0.5 text-[13px] font-bold">
              {project.entry_date ? new Date(project.entry_date).toLocaleDateString("en-AU") : "—"}
            </div>
          </div>
          <div className="rounded-lg bg-[#f6f5f2] px-3.5 py-3">
            <div className="text-[9px] uppercase tracking-wider text-[#8c887f]">Site</div>
            <div className="mt-0.5 text-[13px] font-bold">
              {[project.lot_no && `Lot ${project.lot_no}`, project.address, project.suburb].filter(Boolean).join(", ") || "—"}
            </div>
          </div>
        </div>

        <div className="mt-5 overflow-x-auto">
          <table className="w-full table-fixed text-sm">
            {colGroup}
            <thead>
              <tr className="bg-[#f6f5f2] text-left text-[9px] uppercase tracking-wider text-[#8c887f]">
                <th className={`rounded-l-lg px-2.5 py-2 font-semibold ${hasNotes || project.show_qty_on_quote || showPrices ? "" : "rounded-r-lg"} ${hasNotes ? "max-sm:rounded-r-lg" : ""}`}>Product</th>
                {hasNotes && <th className={`hidden px-2.5 py-2 font-semibold sm:table-cell ${project.show_qty_on_quote || showPrices ? "" : "rounded-r-lg"}`}>Notes</th>}
                {project.show_qty_on_quote && <th className={`px-2.5 py-2 text-right font-semibold ${showPrices ? "" : "rounded-r-lg"}`}>Qty</th>}
                {showPrices && <th className="rounded-r-lg px-2.5 py-2 text-right font-semibold">Price</th>}
              </tr>
            </thead>
            <tbody>
              {renderRows(mainComputed)}
              {mainComputed.length === 0 && (
                <tr>
                  <td colSpan={colCount} className="py-6 text-center text-gray-500">
                    No line items.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {project.notes && (
          <div className="mt-4 rounded-lg bg-[#f6f5f2] px-3.5 py-2.5 text-xs text-[#6b6862]">{project.notes}</div>
        )}

        <div className="mt-4 flex justify-end">
          <div className="w-full rounded-lg bg-[#f6f5f2] p-3.5 sm:w-64">
            <div className="flex justify-between py-0.5 text-sm text-[#6b6862]">
              <span>Subtotal</span>
              <span className="text-[#201f1c]">{fmtCurrency(subtotal)}</span>
            </div>
            <div className="flex justify-between py-0.5 text-sm text-[#6b6862]">
              <span>GST (10%)</span>
              <span className="text-[#201f1c]">{fmtCurrency(gst)}</span>
            </div>
            <div className="mt-1.5 flex justify-between border-t border-[#e4e1da] pt-2 text-base font-extrabold">
              <span>Total</span>
              <span>{fmtCurrency(total)}</span>
            </div>
          </div>
        </div>

        {optionData.length > 0 && (
          <div className="mt-6">
            <div className="border-b-2 border-[#201f1c] pb-1">
              <div className="text-lg font-extrabold uppercase tracking-wide text-[#201f1c]">Optional extras</div>
              <div className="text-xs font-semibold text-[#4a4842]">Not included in the total above</div>
            </div>
            {optionData.map((o) => {
              const isAccepted = alreadyAccepted.includes(o.key) || (!!accepted && picked.includes(o.key));
              return (
                <div key={o.key} className="mt-3 rounded-lg border border-[#e4e1da] p-3">
                  <div className="flex items-center justify-between gap-3 text-sm font-bold">
                    <span>{optionTitle(project.option_titles, o.key)}</span>
                    <span className="whitespace-nowrap">{fmtCurrency(o.total)} inc GST</span>
                  </div>
                  <table className="mt-1 w-full table-fixed text-sm">
                    {colGroup}
                    <tbody>{renderRows(o.lines)}</tbody>
                  </table>
                  <div className="mt-1 text-right text-xs text-[#6b6862]">
                    {fmtCurrency(o.sub)} + GST {fmtCurrency(o.gst)}
                  </div>
                  {accepted ? (
                    isAccepted && <div className="mt-1 text-xs font-semibold text-green-700">Accepted</div>
                  ) : (
                    <label className="mt-2 flex items-center gap-2 text-sm font-medium">
                      <input
                        type="checkbox"
                        checked={picked.includes(o.key)}
                        onChange={(e) =>
                          setPicked((prev) => (e.target.checked ? [...prev, o.key] : prev.filter((x) => x !== o.key)))
                        }
                      />
                      Add Option {o.key} to my order
                    </label>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {termsAndConditions && termsAndConditions.trim() && (
          <div className="mt-6 border-t border-gray-100 pt-4">
            <div className="text-[9px] font-semibold uppercase tracking-wider text-[#8c887f]">Terms &amp; Conditions</div>
            <div className="mt-2 space-y-1.5">
              {termsAndConditions
                .split(/\n\s*\n/)
                .map((p) => p.trim())
                .filter(Boolean)
                .map((paragraph, i) => (
                  <p key={i} className="text-[9.5px] leading-relaxed text-[#6b6862]">
                    {paragraph}
                  </p>
                ))}
            </div>
          </div>
        )}

        {/* Acceptance */}
        {!superseded && (
        <div id="accept-quote" className={`mt-6 rounded-xl border border-[#e4e1da] bg-[#fdf8ec] p-5${accepted ? "" : " print:hidden"}`}>
          {accepted ? (
            <div className="flex items-center gap-3">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-green-600 text-white">✓</div>
              <div>
                <div className="font-semibold text-[#201f1c]">Quote accepted</div>
                <div className="text-sm text-[#6b6862]">
                  Signed by {accepted.accepted_name} on {new Date(accepted.accepted_at).toLocaleString("en-AU")}
                </div>
              </div>
            </div>
          ) : (
            <>
              <div className="font-semibold text-[#201f1c]">Accept this quote</div>
              <p className="mt-1 text-xs text-[#6b6862]">
                By typing your name below and ticking the box, you accept this quote and its total of{" "}
                {fmtCurrency(payable)} (including GST{picked.length > 0 ? `, with option${picked.length > 1 ? "s" : ""} ${picked.join(", ")}` : ""}), and agree to the terms &amp; conditions above.
              </p>
              <div className="mt-3 flex flex-col gap-3">
                <input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Your full name"
                  className="rounded-lg border border-[#e4e1da] bg-white px-3 py-2 text-sm"
                />
                <label className="flex items-start gap-2 text-sm text-[#6b6862]">
                  <input
                    type="checkbox"
                    checked={agreed}
                    onChange={(e) => setAgreed(e.target.checked)}
                    className="mt-0.5"
                  />
                  I have read and accept this quote and the terms &amp; conditions above.
                </label>
                {error && <div className="text-sm text-red-700">{error}</div>}
                <button
                  onClick={submitAccept}
                  disabled={submitting}
                  className="self-start rounded-lg bg-accent px-5 py-2.5 text-sm font-semibold text-white disabled:opacity-60"
                >
                  {submitting ? "Submitting..." : "Accept quote"}
                </button>
              </div>
            </>
          )}
        </div>
        )}

        <div className="mt-6 flex justify-between border-t border-gray-100 pt-3 text-[10px] text-[#9a968d]">
          <span>Better Batt Insulation</span>
          <span>Thank you for the opportunity to quote.</span>
        </div>
      </div>
    </div>
  );
}
