"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import PoSendActions from "./PoSendActions";
import { createClient } from "@/lib/supabase/client";
import { logAudit } from "@/lib/audit";
import { packsOf, plural, splitPacks, unitsOf } from "@/lib/units";
import { fuelLevyAmount } from "@/lib/poFuel";
import { todayAU } from "@/lib/dates";
import { discountOf, fmtDateAU, fmtPct, loadSupplierQuotes, quoteIsCurrent, quoteRefText, type SupplierQuote, type SupplierQuotePrice } from "@/lib/supplierQuotes";

type Supplier = { id: string; name: string };

type Part = {
  id: string;
  code: string | null;
  name: string;
  pack_per_multi: number;
  pack_cost_ex_gst: number;
  supplier_id: string | null;
  multi?: number | null;
  pks?: number | null;
  stock_on_hand?: number | null;
  pack_unit?: string | null;
  multi_unit?: string | null;
};

type PurchaseOrder = {
  id: string;
  po_number: string | null;
  supplier_id: string | null;
  status: "Draft" | "Ordered" | "Received";
  order_date: string | null;
  delivery_address: string | null;
  site_contact_name: string | null;
  site_contact_phone: string | null;
  delivery_date: string | null;
  delivery_time: string | null;
  notes: string | null;
  fuel_levy_type?: string | null;
  fuel_levy_value?: number | null;
  site_delivery?: boolean;
  pickup?: boolean;
  delivered_at?: string | null;
  // Supplier price quote the order is placed under (migration 0131).
  supplier_quote_id?: string | null;
  supplier_quote_ref?: string | null;
  archived: boolean;
};

type Line = {
  id?: string;
  part_id: string | null;
  // Ordering is always in loose packs — we never order by the multi-pack. qty_multi is kept
  // (always 0) purely so the database row shape matches purchase_order_lines.
  qty_multi: number;
  qty_pks: number;
  // Receiving is different: stock can turn up as full multi-packs, loose packs, or both.
  received_multi: number;
  received_pks: number;
  unit_cost: number | null;
  // List price per pack when the line is costed at a supplier quote price (migration 0131), else null.
  list_cost?: number | null;
  // The work order (job) this line is for, when the PO was drafted from one.
  work_order_id?: string | null;
};

function fmtCurrency(n: number) {
  return n.toLocaleString("en-AU", { style: "currency", currency: "AUD" });
}

export default function PurchaseOrderEditor({
  purchaseOrder,
  lines,
  suppliers,
  parts,
  isAdmin,
  initial,
  woNumbers = {},
}: {
  purchaseOrder: PurchaseOrder | null;
  lines: Line[];
  suppliers: Supplier[];
  parts: Part[];
  isAdmin: boolean;
  /** Prefill for a brand-new PO started from elsewhere (e.g. a picking slip's "Order shortfall"). Ignored when editing an existing PO. */
  /** work order id -> number, to label which job each line is for. */
  woNumbers?: Record<string, string>;
  initial?: { part_id?: string; qty_pks?: number; supplier_id?: string; delivery_address?: string; notes?: string } | null;
}) {
  const supabase = createClient();
  const router = useRouter();
  const isNew = !purchaseOrder;
  const partById = useMemo(() => Object.fromEntries(parts.map((p) => [p.id, p])), [parts]);

  // Delivered straight to a job site: no stock goes into inventory, we just tick it delivered.
  const [siteDelivery, setSiteDelivery] = useState(!!purchaseOrder?.site_delivery);
  const [pickup, setPickup] = useState(!!purchaseOrder?.pickup);
  const [deliveredAt, setDeliveredAt] = useState<string | null>(purchaseOrder?.delivered_at ?? null);
  const [delivering, setDelivering] = useState(false);

  const [form, setForm] = useState({
    supplier_id: purchaseOrder?.supplier_id || (isNew ? initial?.supplier_id : undefined) || "",
    status: purchaseOrder?.status || "Draft",
    order_date: purchaseOrder?.order_date || todayAU(),
    delivery_address: purchaseOrder?.delivery_address || (isNew ? initial?.delivery_address : undefined) || "",
    site_contact_name: purchaseOrder?.site_contact_name || "",
    site_contact_phone: purchaseOrder?.site_contact_phone || "",
    delivery_date: purchaseOrder?.delivery_date || "",
    delivery_time: purchaseOrder?.delivery_time || "",
    notes: purchaseOrder?.notes || (isNew ? initial?.notes : undefined) || "",
    fuel_levy_type: (purchaseOrder?.fuel_levy_type === "percent" ? "percent" : "amount") as "amount" | "percent",
    fuel_levy_value: purchaseOrder?.fuel_levy_value ? String(Number(purchaseOrder.fuel_levy_value)) : "",
  });

  // Only the selected supplier's own products should be pickable on a line item — with no
  // supplier chosen yet, every product is available so the form isn't stuck unusable.
  const availableParts = useMemo(
    () => (form.supplier_id ? parts.filter((p) => p.supplier_id === form.supplier_id) : parts),
    [parts, form.supplier_id]
  );

  // Supplier price quotes ("pricing support", e.g. Fletcher quote 20080425 Maple Living prices). Lines on a PO
  // placed under a quote cost at the quote price, and the quote number goes on the PO for the supplier to apply.
  const [quotes, setQuotes] = useState<{ quote: SupplierQuote; prices: SupplierQuotePrice[] }[]>([]);
  const [quoteId, setQuoteId] = useState<string>(purchaseOrder?.supplier_quote_id || "");
  const quotesSupplier = useRef<string | null>(null);
  const activeQuote = quotes.find((q) => q.quote.id === quoteId) || null;
  const quotePriceByPart = useMemo(
    () => Object.fromEntries((activeQuote?.prices ?? []).map((p) => [p.part_id, p])) as Record<string, SupplierQuotePrice>,
    [activeQuote]
  );

  /** Unit cost (and list price beside it) for a product: the quote price when the chosen quote covers it. */
  function priceFor(partId: string | null | undefined, priceMap = quotePriceByPart): { unit_cost: number; list_cost: number | null } {
    const part = partId ? partById[partId] : undefined;
    const qp = partId ? priceMap[partId] : undefined;
    if (qp) return { unit_cost: Number(qp.quote_price), list_cost: qp.list_price ?? (Number(part?.pack_cost_ex_gst) || null) };
    return { unit_cost: Number(part?.pack_cost_ex_gst) || 0, list_cost: null };
  }

  const [lineItems, setLineItems] = useState<Line[]>(() => {
    if (lines.length > 0) return lines.map((l) => ({ ...l }));
    if (isNew && initial?.part_id) {
      const part = parts.find((p) => p.id === initial.part_id);
      return [
        {
          part_id: initial.part_id,
          qty_multi: 0,
          qty_pks: initial.qty_pks || 0,
          received_multi: 0,
          received_pks: 0,
          unit_cost: part?.pack_cost_ex_gst || 0,
          list_cost: null,
        },
      ];
    }
    return [];
  });

  const [saving, setSaving] = useState(false);
  // Auto-save (existing purchase orders): saves a couple of seconds after the last change, like quotes.
  const snapshot = JSON.stringify([form, lineItems, siteDelivery, pickup, quoteId]);
  const [savedSnap, setSavedSnap] = useState(snapshot);
  const saveRef = useRef<(silent?: boolean) => Promise<void>>(async () => {});
  // The status is only sent by auto-save once someone has changed it here, so a stale screen can't undo
  // a status set elsewhere (emailing the PO, applying received stock).
  const [statusTouched, setStatusTouched] = useState(false);
  // Regular delivery addresses (table exists after migration 0060; the picker just stays hidden until then).
  const [addresses, setAddresses] = useState<{ id: string; label: string; address: string }[]>([]);
  useEffect(() => {
    supabase
      .from("delivery_addresses")
      .select("id, label, address")
      .order("label")
      .then(({ data, error }) => {
        if (!error && data) setAddresses(data as any);
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const savedAddress = addresses.find((a) => a.address.trim().toLowerCase() === form.delivery_address.trim().toLowerCase());
  async function saveAddress() {
    const address = form.delivery_address.trim();
    if (!address) return;
    const label = (window.prompt("Name for this address (e.g. Warehouse)", "") ?? "").trim();
    const { data, error: e } = await supabase.from("delivery_addresses").insert({ label, address }).select("id, label, address").single();
    if (e) return setError(`Couldn't save the address: ${e.message}`);
    setAddresses((a) => [...a, data as any].sort((x, y) => x.label.localeCompare(y.label)));
  }
  async function removeAddress(id: string) {
    if (!window.confirm("Remove this address from the list? Existing orders keep their address.")) return;
    const { error: e } = await supabase.from("delivery_addresses").delete().eq("id", id);
    if (!e) setAddresses((a) => a.filter((x) => x.id !== id));
  }
  // Regular site contacts (table exists after migration 0065; the picker just stays hidden until then).
  const [contacts, setContacts] = useState<{ id: string; name: string; phone: string }[]>([]);
  useEffect(() => {
    supabase
      .from("site_contacts")
      .select("id, name, phone")
      .order("name")
      .then(({ data, error }) => {
        if (!error && data) setContacts(data as any);
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const savedContact = contacts.find((c) => c.name.trim().toLowerCase() === form.site_contact_name.trim().toLowerCase());
  async function saveContact() {
    const name = form.site_contact_name.trim();
    if (!name) return;
    const { data, error: e } = await supabase.from("site_contacts").insert({ name, phone: form.site_contact_phone.trim() }).select("id, name, phone").single();
    if (e) return setError(`Couldn't save the contact: ${e.message}`);
    setContacts((c) => [...c, data as any].sort((x, y) => x.name.localeCompare(y.name)));
  }
  async function removeContact(id: string) {
    if (!window.confirm("Remove this contact from the list? Existing orders keep their contact.")) return;
    const { error: e } = await supabase.from("site_contacts").delete().eq("id", id);
    if (!e) setContacts((c) => c.filter((x) => x.id !== id));
  }
  // The number this order is about to get (shown on a new order so it can be quoted when phoning it through).
  const [nextPo, setNextPo] = useState<string | null>(null);
  useEffect(() => {
    if (!purchaseOrder) {
      supabase.rpc("next_po_number_preview").then(({ data, error }) => {
        if (!error && typeof data === "string") setNextPo(data);
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [applying, setApplying] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function addLine() {
    const first = availableParts[0];
    setLineItems((prev) => [
      ...prev,
      {
        part_id: first?.id || null,
        qty_multi: 0,
        qty_pks: 0,
        received_multi: 0,
        received_pks: 0,
        ...priceFor(first?.id),
      },
    ]);
  }

  /** Switch the quote the order is placed under and re-cost the lines: quote prices where it covers the product,
   *  and lines that were on a quote price go back to their list price. */
  function chooseQuote(id: string, list = quotes) {
    setQuoteId(id);
    const q = list.find((x) => x.quote.id === id);
    const map = Object.fromEntries((q?.prices ?? []).map((p) => [p.part_id, p])) as Record<string, SupplierQuotePrice>;
    setLineItems((prev) =>
      prev.map((l) => {
        if (!l.part_id) return l;
        if (map[l.part_id]) return { ...l, ...priceFor(l.part_id, map) };
        if (l.list_cost != null) return { ...l, unit_cost: Number(l.list_cost), list_cost: null };
        return l;
      })
    );
  }

  // Load the supplier's quotes whenever the supplier changes. A new order picks the newest current quote by itself.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const list = await loadSupplierQuotes(supabase, form.supplier_id);
      if (cancelled) return;
      setQuotes(list);
      const firstLoad = quotesSupplier.current === null;
      quotesSupplier.current = form.supplier_id;
      if (firstLoad && !isNew) return; // an existing PO keeps the quote (and prices) it was saved with
      const keep = list.find((q) => q.quote.id === quoteId);
      if (keep && firstLoad) return;
      const current = list.find((q) => quoteIsCurrent(q.quote, form.order_date));
      chooseQuote(isNew && current ? current.quote.id : keep ? keep.quote.id : "", list);
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form.supplier_id]);

  function updateLine(idx: number, patch: Partial<Line>) {
    // A product that isn't sold in multis can never hold a received multi count.
    if (patch.part_id !== undefined && !unitsOf(patch.part_id ? partById[patch.part_id] : undefined).hasBulk) patch = { ...patch, received_multi: 0 };
    setLineItems((prev) => prev.map((l, i) => (i === idx ? { ...l, ...patch } : l)));
  }

  /** Fill Received from Ordered on every line: whole multis first, the rest loose (multi products only). */
  function receiveAsOrdered() {
    const hasEntries = lineItems.some((l) => (Number(l.received_multi) || 0) || (Number(l.received_pks) || 0));
    if (hasEntries && !confirm("Replace the received quantities already entered with the ordered quantities?")) return;
    setLineItems((prev) =>
      prev.map((l) => {
        if (!l.part_id) return l;
        const sp = splitPacks(partById[l.part_id], Number(l.qty_pks) || 0);
        return { ...l, received_multi: sp.multi, received_pks: sp.pks };
      })
    );
  }

  /** Received total in single units, or null when nothing has been entered yet. */
  function receivedTotal(l: Line): number | null {
    if (!(Number(l.received_multi) || 0) && !(Number(l.received_pks) || 0)) return null;
    return packsOf(l.part_id ? partById[l.part_id] : undefined, l.received_multi, l.received_pks);
  }

  function removeLine(idx: number) {
    setLineItems((prev) => prev.filter((_, i) => i !== idx));
  }

  function lineTotal(l: Line) {
    // Ordered quantity is always in packs, so the line total is just packs × unit cost.
    return (Number(l.qty_pks) || 0) * (Number(l.unit_cost) || 0);
  }

  // Work orders a line can be linked to (so a PO raised by hand can still be tied to its job).
  const [woOptions, setWoOptions] = useState<{ id: string; label: string }[]>([]);
  useEffect(() => {
    (async () => {
      const { data } = await supabase
        .from("work_orders")
        .select("id, wo_number, projects(quote_number, revision_letter, address, suburb, customers(name))")
        .eq("archived", false)
        .order("created_at", { ascending: false })
        .limit(250);
      setWoOptions(
        ((data ?? []) as any[]).map((w) => {
          const pr = Array.isArray(w.projects) ? w.projects[0] : w.projects;
          const cu = Array.isArray(pr?.customers) ? pr.customers[0] : pr?.customers;
          return { id: w.id, label: [w.wo_number, cu?.name, [pr?.address, pr?.suburb].filter(Boolean).join(", ")].filter(Boolean).join(" · ") };
        })
      );
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const showJobs = true;
  const subtotal = lineItems.reduce((s, l) => s + lineTotal(l), 0);
  const fuelLevy = fuelLevyAmount(subtotal, form.fuel_levy_type, form.fuel_levy_value);
  const gst = (subtotal + fuelLevy) * 0.1;
  const grandTotal = subtotal + fuelLevy + gst;
  // What the quote saves against list price on this order.
  const listValue = lineItems.reduce((s, l) => s + (Number(l.qty_pks) || 0) * (l.list_cost != null ? Number(l.list_cost) : Number(l.unit_cost) || 0), 0);
  const quoteSaving = listValue - subtotal;
  const quotedLines = lineItems.filter((l) => l.part_id && l.list_cost != null).length;
  const quoteExpired = !!activeQuote && !quoteIsCurrent(activeQuote.quote, form.order_date);

  async function save(silent = false) {
    const savingSnap = snapshot;
    setSaving(true);
    setError(null);

    // po_number is auto-assigned by the database (a sequence, like "BB18143") — it's never
    // sent here, so a new row gets its default and an existing one keeps whatever it has.
    const payload = {
      supplier_id: form.supplier_id || null,
      ...(!silent || isNew || statusTouched ? { status: form.status } : {}),
      order_date: form.order_date || null,
      delivery_address: form.delivery_address || null,
      site_contact_name: form.site_contact_name || null,
      site_contact_phone: form.site_contact_phone || null,
      delivery_date: form.delivery_date || null,
      delivery_time: form.delivery_time || null,
      notes: form.notes || null,
      // Site-delivery flag needs migration 0073; only sent when used (or already present).
      ...(siteDelivery || purchaseOrder?.site_delivery !== undefined ? { site_delivery: siteDelivery } : {}),
      // Needs migration 0100; only sent when used (or already present) so saving works before it is run.
      ...(pickup || purchaseOrder?.pickup !== undefined ? { pickup } : {}),
      // Only sent when used (or already set), so saving still works before migration 0058 is run.
      ...(Number(form.fuel_levy_value) > 0 || purchaseOrder?.fuel_levy_type !== undefined
        ? { fuel_levy_type: form.fuel_levy_type, fuel_levy_value: Number(form.fuel_levy_value) || 0 }
        : {}),
      // Needs migration 0131; only sent when used (or already present).
      ...(quoteId || purchaseOrder?.supplier_quote_id !== undefined
        ? { supplier_quote_id: quoteId || null, supplier_quote_ref: activeQuote ? quoteRefText(activeQuote.quote) : null }
        : {}),
    };

    let poId = purchaseOrder?.id;
    let poNumberForLabel = purchaseOrder?.po_number;

    if (isNew) {
      const { data, error: insertErr } = await supabase.from("purchase_orders").insert(payload).select().single();
      if (insertErr || !data) {
        setError(insertErr?.message || "Failed to create purchase order.");
        setSaving(false);
        return;
      }
      poId = data.id;
      poNumberForLabel = data.po_number;
    } else {
      const { error: updateErr } = await supabase.from("purchase_orders").update(payload).eq("id", poId);
      if (updateErr) {
        setError(updateErr.message);
        setSaving(false);
        return;
      }
      await supabase.from("purchase_order_lines").delete().eq("purchase_order_id", poId);
    }

    const rowsToInsert = lineItems
      .filter((l) => l.part_id)
      .map((l) => ({
        purchase_order_id: poId,
        part_id: l.part_id,
        qty_multi: Number(l.qty_multi) || 0,
        qty_pks: Number(l.qty_pks) || 0,
        received_multi: Number(l.received_multi) || 0,
        received_pks: Number(l.received_pks) || 0,
        unit_cost: Number(l.unit_cost) || 0,
        // Needs migration 0131; only sent when the line is on a quote price.
        ...(l.list_cost != null ? { list_cost: Number(l.list_cost) } : {}),
        // Only sent when set, so saving still works before the work-order column exists.
        ...(l.work_order_id ? { work_order_id: l.work_order_id } : {}),
      }));

    if (rowsToInsert.length > 0) {
      const { error: linesErr } = await supabase.from("purchase_order_lines").insert(rowsToInsert);
      if (linesErr) {
        setError(linesErr.message);
        setSaving(false);
        return;
      }
    }

    setSaving(false);
    if (silent) {
      setSavedSnap(savingSnap);
      return;
    }
    setSavedSnap(savingSnap);
    logAudit(supabase, {
      eventType: isNew ? "create" : "update",
      entityType: "purchase_order",
      entityId: poId,
      entityLabel: poNumberForLabel || "Purchase order",
    });
    router.push(`/dashboard/purchase-orders/${poId}`);
    router.refresh();
  }

  saveRef.current = save;
  const dirty = snapshot !== savedSnap;
  useEffect(() => {
    if (isNew || !dirty || saving) return;
    const t = setTimeout(() => saveRef.current(true), 2500);
    return () => clearTimeout(t);
  }, [snapshot, dirty, saving, isNew]);
  useEffect(() => {
    if (isNew || !dirty) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty, isNew]);

  /** Site delivery: tick delivered (or undo). Marks the PO Received without touching inventory, and stamps the work orders it is for. */
  async function setDelivered(done: boolean) {
    if (!purchaseOrder) return;
    setDelivering(true);
    setError(null);
    const when = done ? new Date().toISOString() : null;
    const { error: err } = await supabase
      .from("purchase_orders")
      .update({ status: done ? "Received" : "Ordered", delivered_at: when, site_delivery: true })
      .eq("id", purchaseOrder.id);
    if (err) {
      setDelivering(false);
      setError(err.message?.includes("delivered_at") || err.message?.includes("site_delivery") ? "Couldn't save — run migration 0073 in Supabase first." : err.message);
      return;
    }
    const woIds = Array.from(new Set(lineItems.map((l) => l.work_order_id).filter(Boolean))) as string[];
    if (woIds.length > 0) await supabase.from("work_orders").update({ materials_delivered_at: when }).in("id", woIds);
    setDeliveredAt(when);
    setSiteDelivery(true);
    setForm((f) => ({ ...f, status: done ? "Received" : "Ordered" }));
    logAudit(supabase, {
      eventType: "update",
      entityType: "purchase_order",
      entityId: purchaseOrder.id,
      entityLabel: purchaseOrder.po_number || "Purchase order",
      details: done ? "Marked delivered to site (no stock receipt)" : "Delivered tick removed",
    });
    setDelivering(false);
    router.refresh();
  }

  async function applyReceivedStock() {
    if (!purchaseOrder) return;
    // Flag lines where what was received doesn't match what was ordered, before anything touches stock.
    const diffs: string[] = [];
    for (const l of lineItems) {
      if (!l.part_id) continue;
      const part = partById[l.part_id];
      const ordered = Number(l.qty_pks) || 0;
      const got = receivedTotal(l) ?? 0;
      if (got !== ordered) {
        const u = unitsOf(part);
        diffs.push(`• ${part?.code || part?.name || "Item"}: ordered ${ordered} ${plural(u.one, ordered)}, received ${got} ${plural(u.one, got)}`);
      }
    }
    const msg =
      "This adds the Received quantities below into Inventory stock on hand, and marks this purchase order as Received. Only do this once the goods have actually arrived." +
      (diffs.length ? `\n\nThese lines don't match what was ordered:\n${diffs.join("\n")}\n\nApply anyway?` : "\n\nContinue?");
    if (!confirm(msg)) return;

    setApplying(true);
    for (const l of lineItems) {
      if (!l.part_id) continue;
      const part = partById[l.part_id];
      if (!part) continue;
      // Multis only count on products sold in multis; anything else is ignored rather than added as hidden stock.
      const receivedMulti = unitsOf(part).hasBulk ? Number(l.received_multi) || 0 : 0;
      const receivedPks = Number(l.received_pks) || 0;
      if (receivedMulti === 0 && receivedPks === 0) continue;

      const { data: current } = await supabase.from("parts").select("multi, pks").eq("id", l.part_id).single();
      if (current) {
        await supabase
          .from("parts")
          .update({
            multi: (current.multi || 0) + receivedMulti,
            pks: (current.pks || 0) + receivedPks,
          })
          .eq("id", l.part_id);
      }
    }

    await supabase.from("purchase_orders").update({ status: "Received" }).eq("id", purchaseOrder.id);
    setForm((f) => ({ ...f, status: "Received" }));
    logAudit(supabase, {
      eventType: "update",
      entityType: "purchase_order",
      entityId: purchaseOrder.id,
      entityLabel: purchaseOrder.po_number || "Purchase order",
      details: "Marked Received; stock applied to inventory",
    });
    setApplying(false);
    router.refresh();
  }

  async function toggleArchive() {
    if (!purchaseOrder) return;
    if (!purchaseOrder.archived && !confirm(`Archive ${purchaseOrder.po_number || "this purchase order"}?`)) return;
    await supabase.from("purchase_orders").update({ archived: !purchaseOrder.archived }).eq("id", purchaseOrder.id);
    logAudit(supabase, {
      eventType: purchaseOrder.archived ? "update" : "delete",
      entityType: "purchase_order",
      entityId: purchaseOrder.id,
      entityLabel: purchaseOrder.po_number || "Purchase order",
      details: purchaseOrder.archived ? "Restored" : "Archived",
    });
    router.push("/dashboard/purchase-orders");
    router.refresh();
  }

  return (
    <div>
      <div className="flex items-center justify-between">
        <div>
          <Link href="/dashboard/purchase-orders" className="text-sm text-[var(--muted)] hover:underline">
            &larr; Purchase orders
          </Link>
          <h1 className="mt-1 text-2xl font-bold">
            {isNew ? "New purchase order" : purchaseOrder!.po_number || "Purchase order"}
          </h1>
        </div>
        <div className="flex items-center gap-3">
          {!isNew && isAdmin && (
            <button onClick={toggleArchive} className="text-sm text-[var(--muted)] hover:underline">
              {purchaseOrder!.archived ? "Restore" : "Archive"}
            </button>
          )}
          {!isNew && (
            <Link
              href={`/dashboard/purchase-orders/${purchaseOrder!.id}/print`}
              className="text-sm text-[var(--muted)] hover:underline"
            >
              Print preview
            </Link>
          )}
          {!isNew && <PoSendActions poId={purchaseOrder!.id} />}
          {!isNew && siteDelivery && (
            deliveredAt || purchaseOrder!.status === "Received" ? (
              <span className="flex items-center gap-2 text-sm">
                <span className="rounded-full bg-green-100 px-3 py-1 font-medium text-green-800">
                  Delivered{deliveredAt ? ` ${new Date(deliveredAt).toLocaleDateString("en-AU")}` : ""}
                </span>
                <button onClick={() => setDelivered(false)} disabled={delivering} className="text-[var(--muted)] hover:underline">
                  Undo
                </button>
              </span>
            ) : (
              <button
                onClick={() => setDelivered(true)}
                disabled={delivering}
                className="rounded-lg bg-green-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-60"
              >
                {delivering ? "Saving…" : "✓ Mark delivered"}
              </button>
            )
          )}
          {!isNew && !siteDelivery && purchaseOrder!.status !== "Received" && (
            <button
              onClick={applyReceivedStock}
              disabled={applying}
              className="rounded-lg border border-[var(--border)] px-4 py-2 text-sm font-medium hover:border-accent disabled:opacity-60"
            >
              {applying ? "Applying..." : "Apply received stock to inventory"}
            </button>
          )}
          {!isNew && (
            <span className="self-center text-xs text-[var(--muted)]">
              {saving ? "Saving..." : error ? "Not saved" : dirty ? "Unsaved changes" : "All changes saved"}
            </span>
          )}
          <button
            onClick={() => save()}
            disabled={saving}
            className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white disabled:opacity-60"
          >
            {saving ? "Saving..." : "Save purchase order"}
          </button>
        </div>
      </div>

      {error && (
        <div className="mt-4 rounded-lg border border-red-300 bg-red-50 px-4 py-2 text-sm text-red-900">
          {error}
        </div>
      )}

      <div className="mt-6 grid grid-cols-1 gap-4 rounded-xl border border-[var(--border)] p-5 sm:grid-cols-2">
        <label className="flex flex-col gap-1 text-sm">
          Supplier
          <select
            className="rounded-lg border border-[var(--border)] px-3 py-2"
            value={form.supplier_id}
            onChange={(e) => setForm({ ...form, supplier_id: e.target.value })}
          >
            <option value="">Select supplier...</option>
            {suppliers.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-sm">
          Status
          <select
            className="rounded-lg border border-[var(--border)] px-3 py-2"
            value={form.status}
            onChange={(e) => {
              setStatusTouched(true);
              setForm({ ...form, status: e.target.value as PurchaseOrder["status"] });
            }}
          >
            {["Draft", "Ordered", "Received"].map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-2 text-sm font-medium sm:col-span-2">
          <input type="checkbox" checked={siteDelivery} onChange={(e) => setSiteDelivery(e.target.checked)} />
          Delivered straight to a job site (no stock receipt — just tick it delivered)
        </label>
        <label className="flex flex-col gap-1 text-sm">
          P/O number
          <div className="flex items-center rounded-lg border border-[var(--border)] bg-[#f2f0ec] px-3 py-2 text-[var(--muted)]">
            {isNew ? (
              nextPo ? (
                <span>
                  <span className="text-lg font-bold text-[var(--text)]">{nextPo}</span>
                  <span className="ml-2 text-xs">confirmed when you save</span>
                </span>
              ) : (
                "Assigned automatically on save"
              )
            ) : (
              <span className="text-lg font-bold text-[var(--text)]">{purchaseOrder!.po_number || "—"}</span>
            )}
          </div>
        </label>
        <label className="flex flex-col gap-1 text-sm">
          Order date
          <input
            type="date"
            className="rounded-lg border border-[var(--border)] px-3 py-2"
            value={form.order_date}
            onChange={(e) => setForm({ ...form, order_date: e.target.value })}
          />
        </label>
        <label className="flex flex-col gap-1 text-sm sm:col-span-2">
          {pickup ? "Pick up from (address)" : "Deliver to (address)"}
          {addresses.length > 0 && (
            <select
              className="rounded-lg border border-[var(--border)] px-3 py-2"
              value={savedAddress?.id ?? ""}
              onChange={(e) => {
                const a = addresses.find((x) => x.id === e.target.value);
                if (a) setForm({ ...form, delivery_address: a.address });
              }}
            >
              <option value="">Pick a regular address…</option>
              {addresses.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.label ? `${a.label} – ${a.address}` : a.address}
                </option>
              ))}
            </select>
          )}
          <input
            className="rounded-lg border border-[var(--border)] px-3 py-2"
            value={form.delivery_address}
            onChange={(e) => setForm({ ...form, delivery_address: e.target.value })}
            placeholder="Site address the order should be delivered to"
          />
          <span className="flex gap-3 text-xs">
            {form.delivery_address.trim() && !savedAddress && (
              <button type="button" onClick={saveAddress} className="text-accent hover:underline">
                Save this address to the list
              </button>
            )}
            {savedAddress && (
              <button type="button" onClick={() => removeAddress(savedAddress.id)} className="text-[var(--muted)] hover:underline">
                Remove from list
              </button>
            )}
          </span>
        </label>
        <label className="flex flex-col gap-1 text-sm">
          Site contact name
          {contacts.length > 0 && (
            <select
              className="rounded-lg border border-[var(--border)] px-3 py-2"
              value={savedContact?.id ?? ""}
              onChange={(e) => {
                const c = contacts.find((x) => x.id === e.target.value);
                if (c) setForm({ ...form, site_contact_name: c.name, site_contact_phone: c.phone });
              }}
            >
              <option value="">Pick a regular contact…</option>
              {contacts.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.phone ? `${c.name} – ${c.phone}` : c.name}
                </option>
              ))}
            </select>
          )}
          <input
            className="rounded-lg border border-[var(--border)] px-3 py-2"
            value={form.site_contact_name}
            onChange={(e) => setForm({ ...form, site_contact_name: e.target.value })}
            placeholder="Or type a different name"
          />
          <span className="flex gap-3 text-xs">
            {form.site_contact_name.trim() && !savedContact && (
              <button type="button" onClick={saveContact} className="text-accent hover:underline">
                Save this contact to the list
              </button>
            )}
            {savedContact && (
              <button type="button" onClick={() => removeContact(savedContact.id)} className="text-[var(--muted)] hover:underline">
                Remove from list
              </button>
            )}
          </span>
        </label>
        <label className="flex flex-col gap-1 text-sm">
          Site contact phone
          <input
            type="tel"
            className="rounded-lg border border-[var(--border)] px-3 py-2"
            value={form.site_contact_phone}
            onChange={(e) => setForm({ ...form, site_contact_phone: e.target.value })}
          />
        </label>
        <div className="flex flex-col gap-1 text-sm sm:col-span-2">
          How does the stock get to us?
          <div className="flex w-fit overflow-hidden rounded-lg border border-[var(--border)] text-sm">
            <button
              type="button"
              onClick={() => setPickup(false)}
              className={`px-4 py-2 ${!pickup ? "bg-accent font-medium text-white" : "hover:bg-black/5"}`}
            >
              Delivery
            </button>
            <button
              type="button"
              onClick={() => setPickup(true)}
              className={`px-4 py-2 ${pickup ? "bg-accent font-medium text-white" : "hover:bg-black/5"}`}
            >
              Pickup
            </button>
          </div>
        </div>
        <label className="flex flex-col gap-1 text-sm">
          {pickup ? "Pickup date" : "Delivery date"}
          <input
            type="date"
            className="rounded-lg border border-[var(--border)] px-3 py-2"
            value={form.delivery_date}
            onChange={(e) => setForm({ ...form, delivery_date: e.target.value })}
          />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          {pickup ? "Pickup time" : "Delivery time"}
          <input
            type="time"
            className="rounded-lg border border-[var(--border)] px-3 py-2"
            value={form.delivery_time}
            onChange={(e) => setForm({ ...form, delivery_time: e.target.value })}
          />
        </label>
        <label className="flex flex-col gap-1 text-sm sm:col-span-2">
          Notes
          <textarea
            className="rounded-lg border border-[var(--border)] px-3 py-2"
            rows={2}
            value={form.notes}
            onChange={(e) => setForm({ ...form, notes: e.target.value })}
          />
        </label>
      </div>

      {(quotes.length > 0 || quoteId) && (
        <div
          className={`mt-6 rounded-xl border-2 p-4 text-sm ${
            activeQuote ? (quoteExpired ? "border-red-400 bg-red-50" : "border-amber-500 bg-amber-50") : "border-[var(--border)]"
          }`}
        >
          <div className="flex flex-wrap items-end justify-between gap-3">
            <label className="flex flex-col gap-1">
              <span className="text-xs font-semibold uppercase tracking-wide text-amber-900">Supplier pricing (quote)</span>
              <select className="rounded-lg border border-[var(--border)] bg-white px-3 py-2" value={quoteId} onChange={(e) => chooseQuote(e.target.value)}>
                <option value="">No quote – list prices</option>
                {quotes
                  .filter((q) => quoteIsCurrent(q.quote, form.order_date) || q.quote.id === quoteId)
                  .map((q) => (
                    <option key={q.quote.id} value={q.quote.id}>
                      {quoteRefText(q.quote)}
                      {q.quote.valid_to ? ` (valid to ${fmtDateAU(q.quote.valid_to)})` : ""}
                      {!quoteIsCurrent(q.quote, form.order_date) ? " – EXPIRED" : ""}
                    </option>
                  ))}
              </select>
            </label>
            <Link href="/dashboard/suppliers/pricing" className="text-xs text-accent hover:underline">
              Manage supplier quotes
            </Link>
          </div>
          {activeQuote ? (
            <p className={`mt-2 ${quoteExpired ? "font-medium text-red-800" : "text-amber-900"}`}>
              {quoteExpired
                ? `This quote expired on ${fmtDateAU(activeQuote.quote.valid_to)} – the supplier will charge list price. Choose another quote or ask for it to be extended.`
                : `"${quoteRefText(activeQuote.quote)}" prints on the PO so the supplier applies it. ${quotedLines} line(s) at quote price${
                    quoteSaving > 0.005 ? `, saving ${fmtCurrency(quoteSaving)} on list (${fmtPct(quoteSaving / (listValue || 1))})` : ""
                  }.`}
            </p>
          ) : (
            <p className="mt-2 text-[var(--muted)]">This supplier has pricing quotes. Pick one to cost the lines at its prices and print its number on the PO.</p>
          )}
        </div>
      )}

      <div className="mt-6">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-bold">Line items</h2>
          <div className="flex items-center gap-4">
            {!isNew && !siteDelivery && purchaseOrder!.status !== "Received" && lineItems.some((l) => l.part_id) && (
              <button onClick={receiveAsOrdered} className="rounded-lg border border-[var(--border)] px-3 py-1 text-sm font-medium hover:border-accent">
                Receive as ordered
              </button>
            )}
            <button onClick={addLine} className="text-sm text-accent hover:underline">
              + Add line
            </button>
          </div>
        </div>

        <p className="mt-1 text-xs text-[var(--muted)]">
          You order by the pack. When stock arrives, press Receive as ordered and change only the lines that came in short or over.
          Received multis can only be entered for products sold in multis.
        </p>

        <div className="mt-3 overflow-x-auto rounded-xl border border-[var(--border)]">
          <table className="w-full whitespace-nowrap text-sm">
            <thead className="bg-[#f2f0ec] text-left text-xs uppercase text-[var(--muted)]">
              <tr>
                <th className="px-3 py-2">Code</th>
                <th className="px-3 py-2">Item</th>
                <th className="px-3 py-2 text-right" style={{ background: "rgba(76,175,110,0.22)", boxShadow: "inset 0 2px 0 #4c8a5a" }}>In stock</th>
                <th className="px-3 py-2 text-right" style={{ background: "rgba(76,175,110,0.22)", boxShadow: "inset 0 2px 0 #4c8a5a" }}>Packs per multi</th>
                {showJobs && <th className="px-3 py-2">Job</th>}
                <th className="px-3 py-2 text-right">Ordered (pks)</th>
                <th className="px-3 py-2 text-right">Unit cost</th>
                <th className="px-3 py-2 text-right">Line total</th>
                {!siteDelivery && <th className="px-3 py-2 text-right">Received multis</th>}
                {!siteDelivery && <th className="px-3 py-2 text-right">Received pks</th>}
                <th className="px-3 py-2"></th>
              </tr>
            </thead>
            <tbody>
              {lineItems.map((l, idx) => (
                <tr key={idx} className={`border-t border-[var(--border)] ${!siteDelivery && receivedTotal(l) !== null && receivedTotal(l) !== (Number(l.qty_pks) || 0) ? "bg-amber-50" : ""}`}>
                  <td className="px-3 py-2 text-[var(--muted)]">{(l.part_id && partById[l.part_id]?.code) || "—"}</td>
                  <td className="px-3 py-2">
                    <select
                      className="rounded-lg border border-[var(--border)] px-2 py-1.5"
                      value={l.part_id || ""}
                      onChange={(e) =>
                        updateLine(idx, {
                          part_id: e.target.value,
                          ...(partById[e.target.value] ? priceFor(e.target.value) : { unit_cost: l.unit_cost, list_cost: null }),
                        })
                      }
                    >
                      <option value="">Select item...</option>
                      {availableParts.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.code ? `${p.code} — ${p.name}` : p.name}
                        </option>
                      ))}
                      {l.part_id && !availableParts.some((p) => p.id === l.part_id) && partById[l.part_id] && (
                        <option value={l.part_id}>
                          {partById[l.part_id].code
                            ? `${partById[l.part_id].code} — ${partById[l.part_id].name}`
                            : partById[l.part_id].name}{" "}
                          (different supplier)
                        </option>
                      )}
                    </select>
                  </td>
                  {(() => {
                    const sp = l.part_id ? partById[l.part_id] : undefined;
                    if (!sp) {
                      return (
                        <>
                          <td className="px-3 py-2 text-right text-[var(--muted)]" style={{ background: "rgba(76,175,110,0.16)" }}>—</td>
                          <td className="px-3 py-2 text-right text-[var(--muted)]" style={{ background: "rgba(76,175,110,0.16)" }}>—</td>
                        </>
                      );
                    }
                    const u = unitsOf(sp);
                    const per = Number(sp.pack_per_multi) || 0;
                    const total = Number(sp.stock_on_hand) || 0;
                    return (
                      <>
                        <td className="px-3 py-2 text-right tabular-nums" style={{ background: "rgba(76,175,110,0.16)" }}>
                          <span className="font-semibold">{total} {plural(u.one, total)}</span>
                          <span className="block text-xs text-[var(--muted)]">
                            {u.hasBulk ? `${Number(sp.multi) || 0} ${plural(u.bulk, Number(sp.multi) || 0)} + ${Number(sp.pks) || 0} loose` : "no multis"}
                          </span>
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums text-[var(--muted)]" style={{ background: "rgba(76,175,110,0.16)" }}>{u.hasBulk && per > 1 ? per : "—"}</td>
                      </>
                    );
                  })()}
                  {showJobs && (
                    <td className="px-3 py-2">
                      <select
                        className="w-full min-w-[11rem] rounded-lg border border-[var(--border)] bg-white px-2 py-1.5 text-xs"
                        value={l.work_order_id ?? ""}
                        onChange={(e) => updateLine(idx, { work_order_id: e.target.value || null })}
                      >
                        <option value="">For stock (no job)</option>
                        {l.work_order_id && !woOptions.some((o) => o.id === l.work_order_id) && (
                          <option value={l.work_order_id}>{woNumbers[l.work_order_id] || "Work order"}</option>
                        )}
                        {woOptions.map((o) => (
                          <option key={o.id} value={o.id}>{o.label}</option>
                        ))}
                      </select>
                      {l.work_order_id && (
                        <Link href={`/dashboard/work-orders/${l.work_order_id}`} className="mt-0.5 block text-xs text-accent hover:underline">
                          Open {woNumbers[l.work_order_id] || "work order"}
                        </Link>
                      )}
                    </td>
                  )}
                  <td className="px-3 py-2">
                    <input
                      type="number"
                      step="1"
                      className="w-full rounded-lg border border-[var(--border)] px-2 py-1.5 text-right"
                      value={l.qty_pks}
                      onChange={(e) => updateLine(idx, { qty_pks: Math.round(Number(e.target.value)) })}
                    />
                  </td>
                  <td className="px-3 py-2">
                    <input
                      type="number"
                      step="0.01"
                      className="w-full rounded-lg border border-[var(--border)] px-2 py-1.5 text-right"
                      value={l.unit_cost ?? 0}
                      onChange={(e) => updateLine(idx, { unit_cost: Number(e.target.value) })}
                    />
                    {(() => {
                      const d = discountOf(l.list_cost, l.unit_cost);
                      if (l.list_cost == null) return null;
                      return (
                        <span className="mt-0.5 block text-right text-xs" title="Price-list price per pack">
                          <span className="text-[var(--muted)] line-through">{fmtCurrency(Number(l.list_cost))}</span>
                          {d && <span className="ml-1 font-medium text-green-700">{fmtPct(d.pct)} off</span>}
                        </span>
                      );
                    })()}
                  </td>
                  <td className="px-3 py-2 text-right font-medium">{fmtCurrency(lineTotal(l))}</td>
                  {!siteDelivery && <td className="px-3 py-2">
                    {l.part_id && unitsOf(partById[l.part_id]).hasBulk ? (
                      <input
                        type="number"
                        step="1"
                        className="w-full rounded-lg border border-[var(--border)] px-2 py-1.5 text-right"
                        value={l.received_multi}
                        onChange={(e) => updateLine(idx, { received_multi: Math.round(Number(e.target.value)) })}
                      />
                    ) : (
                      <div className="rounded-lg bg-[#f2f0ec] px-2 py-1.5 text-right text-[var(--muted)]" title="This product isn't sold in multis">–</div>
                    )}
                  </td>}
                  {!siteDelivery && <td className="px-3 py-2">
                    <input
                      type="number"
                      step="1"
                      className="w-full rounded-lg border border-[var(--border)] px-2 py-1.5 text-right"
                      value={l.received_pks}
                      onChange={(e) => updateLine(idx, { received_pks: Math.round(Number(e.target.value)) })}
                    />
                    {(() => {
                      const got = receivedTotal(l);
                      const ordered = Number(l.qty_pks) || 0;
                      if (got === null || got === ordered) return null;
                      return <span className="mt-0.5 block text-right text-xs font-medium text-amber-700">{got > ordered ? `+${got - ordered} over` : `${ordered - got} short`}</span>;
                    })()}
                  </td>}
                  <td className="px-3 py-2 text-right">
                    <button onClick={() => removeLine(idx)} className="text-[var(--muted)] hover:underline">
                      Remove
                    </button>
                  </td>
                </tr>
              ))}
              {lineItems.length === 0 && (
                <tr>
                  <td colSpan={(showJobs ? 11 : 10) - (siteDelivery ? 2 : 0)} className="px-4 py-8 text-center text-[var(--muted)]">
                    No line items yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        <div className="mt-3 flex items-center justify-between rounded-xl border border-[var(--border)] bg-[#f2f0ec] p-3 text-sm">
          <span className="text-[var(--muted)]">{lineItems.length} line item(s)</span>
          <div className="flex flex-col items-end gap-0.5">
            {quoteSaving > 0.005 && (
              <div className="flex items-center gap-3 text-green-700">
                <span>Saving vs list (quote {activeQuote?.quote.quote_number || purchaseOrder?.supplier_quote_ref || ""})</span>
                <span>{fmtCurrency(quoteSaving)}</span>
              </div>
            )}
            <div className="flex items-center gap-3 text-[var(--muted)]">
              <span>Subtotal (ex GST)</span>
              <span className="text-[var(--text)]">{fmtCurrency(subtotal)}</span>
            </div>
            <div className="flex items-center gap-3 text-[var(--muted)]">
              <span>Fuel levy (ex GST)</span>
              <select
                className="rounded-md border border-[var(--border)] px-1.5 py-1 text-[var(--text)]"
                value={form.fuel_levy_type}
                onChange={(e) => setForm({ ...form, fuel_levy_type: e.target.value as "amount" | "percent" })}
              >
                <option value="amount">$</option>
                <option value="percent">%</option>
              </select>
              <input
                type="text"
                inputMode="decimal"
                placeholder="0"
                className="w-20 rounded-md border border-[var(--border)] px-2 py-1 text-right text-[var(--text)]"
                value={form.fuel_levy_value}
                onChange={(e) => {
                  const v = e.target.value;
                  if (/^\d*\.?\d{0,3}$/.test(v)) setForm({ ...form, fuel_levy_value: v });
                }}
              />
              <span className="w-24 text-right text-[var(--text)]">{fmtCurrency(fuelLevy)}</span>
            </div>
            <div className="flex items-center gap-3 text-[var(--muted)]">
              <span>GST (10%)</span>
              <span className="text-[var(--text)]">{fmtCurrency(gst)}</span>
            </div>
            <div className="mt-1 flex items-center gap-3 border-t border-[var(--border)] pt-1 font-semibold">
              <span>Total (inc GST)</span>
              <span>{fmtCurrency(grandTotal)}</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
