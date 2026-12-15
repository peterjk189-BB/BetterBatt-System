"use client";

import { quoteLabel } from "@/lib/quoteLabel";
import CallLink from "../CallLink";
import QuoteFiles from "./QuoteFiles";
import PartPicker from "@/app/dashboard/PartPicker";
import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { createClient } from "@/lib/supabase/client";
import { logAudit } from "@/lib/audit";
import { LOST_REASONS } from "@/lib/crm";
import { lineSnapshot, pricedPart, type PriceSnapshot } from "@/lib/frozenPrices";
import CrmPanel from "@/app/dashboard/crm/CrmPanel";
import RatingWarning from "@/app/dashboard/customers/RatingWarning";
import { ensureLead } from "@/lib/crmActions";
import SearchSelect from "../SearchSelect";
import { OPTION_KEYS, optionTitle, usedOptionKeys } from "@/lib/quoteOptions";
import { PRICE_TIERS, supplyPackPrice, tierLabel, tierPriceMissing } from "@/lib/priceTiers";
import { activeRateDate, activeRates, hasContractRate, supplyInstallCharge, type ContractRate } from "@/lib/contractPricing";
import { todayAU } from "@/lib/dates";
import { isCashCustomer } from "@/lib/cashCustomer";
import MapsLink from "../MapsLink";
import { DuplicateUnitsButton, SiteUnitsPanel, type SiteUnit } from "./QuoteSiteUnits";
import { hasSupervisor, sameSupervisor, supervisorFrom, supervisorPatch, syncSupervisorToWorkOrders } from "@/lib/siteSupervisor";

type Customer = {
  id: string;
  name: string;
  category: "Builder" | "Retro Fit" | "Private";
  discount_pct: number;
};

type Part = {
  id: string;
  name: string;
  coverage_m2: number;
  pack_per_multi?: number | null;
  pack_cost_ex_gst: number;
  installer_rate_per_m2: number;
  supply_charge_per_pack: number;
  price_retail?: number | null;
  price_trade?: number | null;
  price_regency?: number | null;
  supply_install_rate_per_m2: number;
  is_stock_item: boolean;
  supplier_id?: string | null;
  /** What one pack is called: pack, roll, box (migration 0076). */
  pack_unit?: string | null;
};

/** m² to save for a line entered by quantity: packs x coverage, rounded DOWN to the cent, so every
 *  ceil(m² / coverage) in the system (work orders, picking slips, invoices, reports) gives back exactly the packs typed. */
function m2FromPacks(packs: number, coverage: number) {
  if (!(packs > 0) || !(coverage > 0)) return 0;
  return Math.max(0, Math.floor(packs * coverage * 100 - 1e-6) / 100);
}

function unitLabel(unit: string | null | undefined, n: number) {
  const u = (unit || "pack").trim().toLowerCase();
  if (n === 1) return u;
  return u.endsWith("s") ? u : u === "box" ? "boxes" : `${u}s`;
}

type Project = {
  id: string;
  quote_number: number;
  revision_letter?: string | null;
  customer_id: string | null;
  contact_name: string | null;
  contact_phone: string | null;
  contact_email: string | null;
  /** Builder's site supervisor (migration 0124): copied to the work order, never shown to the customer. */
  site_supervisor_name?: string | null;
  site_supervisor_phone?: string | null;
  site_supervisor_email?: string | null;
  /** The builder's purchase order number for this job (migration 0125). Office only for now. */
  customer_po?: string | null;
  job_type: string;
  category: string | null;
  outcome: "Open" | "Accepted" | "Complete" | "Lost" | "Cancelled" | "Superseded";
  lot_no: string | null;
  address: string | null;
  suburb: string | null;
  entry_date: string;
  notes: string | null;
  contractor_notes?: string | null;
  internal_notes?: string | null;
  quote_markup: number;
  show_qty_on_quote: boolean;
  show_prices_on_quote?: boolean;
  price_tier?: string | null;
  archived: boolean;
  share_token?: string | null;
  emailed_at?: string | null;
  emailed_to?: string | null;
  first_viewed_at?: string | null;
  last_viewed_at?: string | null;
  view_count?: number | null;
  accepted_at?: string | null;
  lost_reason?: string | null; // migration 0107
  lost_note?: string | null; // migration 0107
  accepted_name?: string | null;
  option_titles?: Record<string, string> | null;
  option_accepted?: string[] | null;
  option_adjust?: Record<string, number> | null;
  travel_allowance?: { note: string; amount: number }[] | null;
  non_compliance_fee?: { note: string; amount: number } | null;
};

type Line = {
  id?: string;
  part_id: string | null;
  qty_m2: number;
  /** Supply only (migration 0128): packs typed when the line is entered by quantity; null = entered by m². */
  qty_packs?: number | null;
  note: string | null;
  sort_order: number;
  option_key?: string | null;
  /** Picked from the builder's contract price list: the rate + wording used (copied, so later rate changes don't alter this quote). */
  contract_rate_id?: string | null;
  contract_rate?: number | null;
  contract_description?: string | null;
  /** Editor only: this line uses a normal Inventory product even though the builder has contract rates. */
  _std?: boolean;
  /** Sell prices copied when the quote was first emailed/accepted (migration 0108), so Inventory price changes don't alter it. */
  price_snapshot?: PriceSnapshot | null;
};

/** Values carried over from a site visit when a quote is started from it. */
export type QuotePrefill = {
  /** Set when the quote is started from a site visit; absent when started from the pack calculator. */
  siteVisit?: { id: string; visit_number: number } | null;
  job_type?: string;
  price_tier?: string;
  /** Started from the pack calculator. */
  fromCalculator?: boolean;
  customer_id: string;
  customer_name: string;
  category: string;
  contact_name: string;
  contact_phone: string;
  contact_email: string;
  site_supervisor_name?: string;
  site_supervisor_phone?: string;
  site_supervisor_email?: string;
  address: string;
  suburb: string;
  lines: Line[];
};

const JOB_TYPES = ["SUPPLY & INSTALL", "SUPPLY ONLY"];
const CATEGORIES = ["Builder", "Retro Fit", "Private"];
const OUTCOMES = ["Open", "Accepted", "Complete", "Lost", "Cancelled"];
/** Why a quote was Cancelled (kept in the same reason / note columns as Lost). */
const CANCEL_REASONS = ["Customer pulled out", "Job didn't go ahead", "Builder cancelled", "Duplicate / replaced quote", "Customer did it themselves", "Other"] as const;

function fmtCurrency(n: number) {
  return n.toLocaleString("en-AU", { style: "currency", currency: "AUD" });
}

function computeLine(part: Part | undefined, qty: number, tier: string | null, contractRate?: number | null) {
  if (!part) {
    return { packs: 0, usedForCal: 0, materialCost: 0, labourCost: 0, supplyOnlyCharge: 0, supplyInstallCharge: 0 };
  }
  const q = Number(qty) || 0;
  const packs = part.coverage_m2 > 0 ? Math.ceil(q / part.coverage_m2) : 0;
  const usedForCal = packs * part.coverage_m2;
  return {
    packs,
    usedForCal,
    materialCost: packs * part.pack_cost_ex_gst,
    labourCost: q * part.installer_rate_per_m2,
    supplyOnlyCharge: packs * supplyPackPrice(part, tier),
    supplyInstallCharge: supplyInstallCharge(q, part, contractRate),
  };
}

// Work orders already raised from this quote, shown at the top of the page.
type QuoteWorkOrder = {
  id: string;
  wo_number: string;
  entry_date: string | null;
  completed_date: string | null;
  authorised_at: string | null;
  subcontractors: { name: string } | null;
};

function workOrderStatus(wo: QuoteWorkOrder) {
  if (wo.completed_date) return { label: "Completed", cls: "bg-green-100 text-green-800" };
  if (wo.authorised_at) return { label: "Authorised", cls: "bg-blue-100 text-blue-800" };
  return { label: "Awaiting authorisation", cls: "bg-amber-100 text-amber-800" };
}

function shortDate(d: string | null) {
  if (!d) return null;
  return new Date(`${d.slice(0, 10)}T00:00:00`).toLocaleDateString("en-AU", { day: "2-digit", month: "2-digit", year: "numeric" });
}

export default function QuoteEditor({
  project,
  lines,
  customers,
  parts,
  isAdmin,
  canUnlock = false,
  prefill = null,
  crmEnabled = false,
  workOrders = [],
  siteVisits = [],
  siteUnits = [],
}: {
  project: Project | null;
  lines: Line[];
  customers: Customer[];
  parts: Part[];
  isAdmin: boolean;
  /** May use "Unlock for a small fix" on a locked quote: admins, plus office users ticked on the Users page. */
  canUnlock?: boolean;
  prefill?: QuotePrefill | null;
  crmEnabled?: boolean;
  workOrders?: QuoteWorkOrder[];
  siteVisits?: { id: string; visit_number: number; visit_date: string | null; visit_time: string | null; status: string; visit_type: string | null; notes: string | null }[];
  /** Every quote on the same multi-unit site, this one included (migration 0115). Empty when it's a single quote. */
  siteUnits?: SiteUnit[];
}) {
  const supabase = createClient();
  const router = useRouter();
  const partById = useMemo(() => Object.fromEntries(parts.map((p) => [p.id, p])), [parts]);

  // Supply only lines can be entered by quantity once migration 0128 adds project_lines.qty_packs.
  const [qtyColOk, setQtyColOk] = useState(false);
  useEffect(() => {
    let alive = true;
    createClient()
      .from("project_lines")
      .select("qty_packs")
      .limit(1)
      .then(({ error }) => alive && setQtyColOk(!error));
    return () => {
      alive = false;
    };
  }, []);

  // Supplier buttons above the line items: pick a supplier to shorten the product list (most quotes use Fletchers).
  const [supplierNames, setSupplierNames] = useState<Record<string, string>>({});
  const [supplierPick, setSupplierPick] = useState<string>(""); // supplier id, "" = all products
  const SUPPLIER_PICK_KEY = "coverage-quote-supplier";
  useEffect(() => {
    supabase
      .from("suppliers")
      .select("id, name")
      .eq("archived", false)
      .order("name")
      .then(({ data }) => {
        const names: Record<string, string> = Object.fromEntries((data ?? []).map((s: any) => [s.id, s.name]));
        setSupplierNames(names);
        let saved: string | null = null;
        try {
          saved = localStorage.getItem(SUPPLIER_PICK_KEY);
        } catch {
          // storage unavailable — just use the default
        }
        if (saved !== null && (saved === "" || names[saved])) setSupplierPick(saved);
        else {
          const fletcher = Object.entries(names).find(([, n]) => n.toLowerCase().includes("fletcher"));
          if (fletcher) setSupplierPick(fletcher[0]);
        }
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  function chooseSupplier(id: string) {
    setSupplierPick(id);
    try {
      localStorage.setItem(SUPPLIER_PICK_KEY, id);
    } catch {
      // ignore
    }
  }
  const supplierButtons = useMemo(() => {
    const ids = Array.from(new Set(parts.map((p) => p.supplier_id).filter((x): x is string => !!x && !!supplierNames[x])));
    return ids.map((id) => ({ id, name: supplierNames[id] })).sort((a, b) => a.name.localeCompare(b.name));
  }, [parts, supplierNames]);
  const isNew = !project;
  const [tab, setTab] = useState<"details" | "crm" | "visit">("details");
  const [unlocked, setUnlocked] = useState(false);
  /** Site supervisor as last saved, so a change can be carried to this quote's work orders. */
  const savedSupervisor = useRef(supervisorFrom(project));
  const [manualOpen, setManualOpen] = useState(false);
  const [manualName, setManualName] = useState("");
  const [manualHow, setManualHow] = useState("Phone");
  const [manualBusy, setManualBusy] = useState(false);
  async function markAcceptedManually() {
    if (!project) return;
    const who = manualName.trim();
    if (!who) return alert("Enter who accepted (the customer's name).");
    setManualBusy(true);
    const { error } = await supabase
      .from("projects")
      .update({ accepted_at: new Date().toISOString(), accepted_name: `${who} (${manualHow.toLowerCase()}, entered by staff)`, outcome: "Accepted" })
      .eq("id", project.id);
    setManualBusy(false);
    if (error) return alert(error.message);
    logAudit(supabase, {
      eventType: "update",
      entityType: "quote",
      entityId: project.id,
      entityLabel: quoteLabel(project as any),
      details: `Marked accepted manually (${manualHow.toLowerCase()}) — accepted by ${who}`,
    });
    fetch("/api/quotes/accepted", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ project_id: project.id }) }).catch(() => {});
    router.refresh();
    window.location.reload();
  }
  const [revising, setRevising] = useState(false);
  const [versions, setVersions] = useState<{ id: string; revision_letter: string | null; outcome: string }[]>([]);

  // Local copy so a customer created on the fly (below) shows up in the dropdown right away.
  const [customerList, setCustomerList] = useState(customers);
  const [newCustomerOpen, setNewCustomerOpen] = useState(false);
  const [newCustomerForm, setNewCustomerForm] = useState({
    name: "",
    category: "Private" as Customer["category"],
    discount_pct: 0,
  });
  const [savingCustomer, setSavingCustomer] = useState(false);
  const [linkCopied, setLinkCopied] = useState(false);

  const [emailOpen, setEmailOpen] = useState(false);
  const [emailAddress, setEmailAddress] = useState(project?.contact_email || "");
  const [emailMessage, setEmailMessage] = useState("");
  const [emailAttachPl, setEmailAttachPl] = useState(false);
  const [emailSending, setEmailSending] = useState(false);
  const [emailError, setEmailError] = useState("");
  const [emailSent, setEmailSent] = useState(false);

  async function copyCustomerLink() {
    if (!project?.share_token) return;
    const url = `${window.location.origin}/quote/${project.share_token}`;
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      window.prompt("Copy this link:", url);
      return;
    }
    setLinkCopied(true);
    setTimeout(() => setLinkCopied(false), 2000);
  }

  async function sendQuoteEmail() {
    if (!project) return;
    if (!emailAddress.trim()) {
      setEmailError("Enter an email address");
      return;
    }
    setEmailSending(true);
    setEmailError("");
    try {
      const res = await fetch("/api/quote-email", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ project_id: project.id, to_email: emailAddress.trim(), message: emailMessage, attach_pl: emailAttachPl }),
      });
      const data = await res.json();
      if (!res.ok) {
        setEmailError(data.error || "Something went wrong");
        return;
      }
      setEmailSent(true);
      setEmailedInfo({ at: data.emailed_at || new Date().toISOString(), to: data.emailed_to || emailAddress.trim() });
    } catch {
      setEmailError("Something went wrong");
    } finally {
      setEmailSending(false);
    }
  }

  const [form, setForm] = useState({
    customer_id: project?.customer_id || prefill?.customer_id || "",
    contact_name: project?.contact_name || prefill?.contact_name || "",
    contact_phone: project?.contact_phone || prefill?.contact_phone || "",
    contact_email: project?.contact_email || prefill?.contact_email || "",
    site_supervisor_name: project?.site_supervisor_name || prefill?.site_supervisor_name || "",
    site_supervisor_phone: project?.site_supervisor_phone || prefill?.site_supervisor_phone || "",
    site_supervisor_email: project?.site_supervisor_email || prefill?.site_supervisor_email || "",
    job_type: project?.job_type || prefill?.job_type || "SUPPLY & INSTALL",
    category: project?.category || prefill?.category || "",
    outcome: project?.outcome || "Open",
    lost_reason: project?.lost_reason || "",
    lost_note: project?.lost_note || "",
    customer_po: project?.customer_po || "",
    lot_no: project?.lot_no || "",
    address: project?.address || prefill?.address || "",
    suburb: project?.suburb || prefill?.suburb || "",
    entry_date: project?.entry_date || todayAU(),
    notes: project?.notes || "",
    contractor_notes: project?.contractor_notes || "",
    internal_notes: project?.internal_notes || "",
    // Saved markup includes the travel allowance (so every quote view/total picks it up); take it back out for editing.
    quote_markup:
      Math.round(((project?.quote_markup ?? 0) - (project?.travel_allowance ?? []).reduce((a, t) => a + (Number(t.amount) || 0), 0) - (Number(project?.non_compliance_fee?.amount) || 0)) * 10000) / 10000,
    show_qty_on_quote: project?.show_qty_on_quote ?? false,
    show_prices_on_quote: project?.show_prices_on_quote ?? false,
    price_tier: project ? project.price_tier || "" : prefill?.price_tier || "retail", // new supply-only quotes price from Retail by default
  });

  // The discount/markup can be entered as a flat $ amount or as a % of the line-items
  // subtotal — either way it's saved as a single $ figure (quote_markup), matching how
  // the business has always tracked it. Percent is just a convenience for entering it.
  const [adjustMode, setAdjustMode] = useState<"amount" | "percent">("amount");
  const [adjustPercent, setAdjustPercent] = useState(0);
  // What's typed in the adjustment box, kept as text so "-" (before the digits) isn't wiped while typing.
  const [markupText, setMarkupText] = useState(form.quote_markup ? String(form.quote_markup) : "");
  const [percentText, setPercentText] = useState(adjustPercent ? String(adjustPercent) : "");
  useEffect(() => {
    if ((Number(markupText) || 0) !== Number(form.quote_markup || 0)) setMarkupText(form.quote_markup ? String(form.quote_markup) : "");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form.quote_markup]);
  useEffect(() => {
    if ((Number(percentText) || 0) !== Number(adjustPercent || 0)) setPercentText(adjustPercent ? String(adjustPercent) : "");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [adjustPercent]);

  const [lineItems, setLineItems] = useState<Line[]>(
    lines.length > 0
      ? lines.map((l) => ({ ...l }))
      : prefill && prefill.lines.length > 0
      ? prefill.lines.map((l) => ({ ...l }))
      : [{ part_id: "", qty_m2: 0, note: "", sort_order: 0 }]
  );

  // Optional extras ("Option A", "Option B"...). Lines with option_key belong to that option.
  const [optionKeys, setOptionKeys] = useState<string[]>(() => usedOptionKeys(lineItems, project?.option_titles));
  const [optTitles, setOptTitles] = useState<Record<string, string>>(project?.option_titles ?? {});
  const [emailedInfo, setEmailedInfo] = useState<{ at: string; to: string } | null>(
    project?.emailed_at ? { at: project.emailed_at, to: project.emailed_to || "" } : null
  );
  const [optAccepted, setOptAccepted] = useState<string[]>(project?.option_accepted ?? []);
  // Internal travel allowance: contractor cost only, never shown to the customer. Tick the box, then add amounts.
  const [travel, setTravel] = useState<{ note: string; amount: string }[]>(() =>
    (project?.travel_allowance ?? []).map((t) => ({ note: t.note || "", amount: Number(t.amount) ? String(t.amount) : "" }))
  );
  const [travelOn, setTravelOn] = useState((project?.travel_allowance ?? []).length > 0);
  // Non-compliance fee: not a visible line; folded into the quote total (like travel) and carried onto the work order.
  const [ncOn, setNcOn] = useState(!!project?.non_compliance_fee && Number(project.non_compliance_fee.amount) > 0);
  const [ncNote, setNcNote] = useState(project?.non_compliance_fee?.note || "");
  const [ncAmount, setNcAmount] = useState(Number(project?.non_compliance_fee?.amount) ? String(project?.non_compliance_fee?.amount) : "");
  // Per-option discount/markup. Entered as $ or %, saved as a $ amount per option (option_adjust).
  const [optAdjMode, setOptAdjMode] = useState<Record<string, "amount" | "percent">>({});
  const [optAdjText, setOptAdjText] = useState<Record<string, string>>(() =>
    Object.fromEntries(Object.entries(project?.option_adjust ?? {}).filter(([, v]) => Number(v)).map(([k, v]) => [k, String(v)]))
  );

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Auto-save (existing quotes only): a few seconds after you stop typing, changes are saved quietly.
  const snapshot = JSON.stringify([form, lineItems, optionKeys, optTitles, optAccepted, optAdjMode, optAdjText, travel, travelOn, ncOn, ncNote, ncAmount]);
  const [savedSnap, setSavedSnap] = useState(snapshot);
  const saveRef = useRef<(silent?: boolean) => Promise<void>>(async () => {});
  const savingRef = useRef(false);

  function addOption() {
    const next = OPTION_KEYS.find((k) => !optionKeys.includes(k));
    if (!next) return;
    setOptionKeys((prev) => [...prev, next]);
    setLineItems((prev) => [...prev, { part_id: "", qty_m2: 0, note: "", sort_order: prev.length, option_key: next }]);
  }

  function removeOption(key: string) {
    const has = lineItems.some((l) => l.option_key === key && l.part_id);
    if (has && !confirm(`Remove Option ${key} and its lines?`)) return;
    setOptionKeys((prev) => prev.filter((k) => k !== key));
    setLineItems((prev) => prev.filter((l) => l.option_key !== key));
    setOptAccepted((prev) => prev.filter((k) => k !== key));
    setOptAdjText((prev) => {
      const n = { ...prev };
      delete n[key];
      return n;
    });
    setOptTitles((prev) => {
      const n = { ...prev };
      delete n[key];
      return n;
    });
  }

  function toggleOptions(on: boolean) {
    if (on) addOption();
    else if (optionKeys.length === 0 || confirm("Remove all optional extras from this quote?")) {
      setOptionKeys([]);
      setOptTitles({});
      setOptAccepted([]);
      setOptAdjText({});
      setLineItems((prev) => prev.filter((l) => !l.option_key));
    }
  }

  function setCustomer(customerId: string) {
    if (customerId === "__new__") {
      setNewCustomerForm({ name: form.customer_id ? "" : prefill?.customer_name || "", category: (form.category as Customer["category"]) || "Private", discount_pct: 0 });
      setNewCustomerOpen(true);
      return;
    }
    const c = customerList.find((x) => x.id === customerId);
    setForm((f) => ({ ...f, customer_id: customerId, category: c?.category || f.category, ...(!project && (c as any)?.price_tier ? { price_tier: (c as any).price_tier } : {}) }));
  }

  async function saveNewCustomer() {
    if (!newCustomerForm.name.trim()) {
      alert("Please enter a customer name.");
      return;
    }
    setSavingCustomer(true);
    const { data, error: insertErr } = await supabase
      .from("customers")
      .insert({
        name: newCustomerForm.name.trim(),
        category: newCustomerForm.category,
        discount_pct: newCustomerForm.discount_pct,
        payment_terms: "7 Days",
      })
      .select()
      .single();
    setSavingCustomer(false);
    if (insertErr || !data) {
      alert(insertErr?.message || "Failed to create customer.");
      return;
    }
    const created = data as Customer;
    setCustomerList((prev) => [...prev, created].sort((a, b) => a.name.localeCompare(b.name)));
    setForm((f) => ({ ...f, customer_id: created.id, category: created.category || f.category }));
    setNewCustomerOpen(false);
  }

  function updateLine(idx: number, patch: Partial<Line>) {
    setLineItems((prev) => prev.map((l, i) => (i === idx ? { ...l, ...patch } : l)));
  }

  function addLine(key: string | null = null) {
    // Supply only lines start in Qty (packs / rolls); supply & install stays m².
    const byQty = form.job_type === "SUPPLY ONLY" && qtyColOk;
    setLineItems((prev) => [...prev, { part_id: "", qty_m2: 0, note: "", sort_order: prev.length, ...(byQty ? { qty_packs: 0 } : {}), ...(key ? { option_key: key } : {}) }]);
  }

  /** Product changed: a line entered by quantity keeps its packs and works out m² for the new product's coverage. */
  function pickPart(idx: number, id: string) {
    setLineItems((prev) =>
      prev.map((l, i) => {
        if (i !== idx) return l;
        const next: Line = { ...l, part_id: id };
        if (l.qty_packs != null) next.qty_m2 = m2FromPacks(Number(l.qty_packs) || 0, Number(partById[id]?.coverage_m2) || 0);
        return next;
      })
    );
  }

  /** Switch one line between entering a quantity (packs / rolls) and entering m². */
  function setLineMode(idx: number, mode: "qty" | "m2") {
    setLineItems((prev) =>
      prev.map((l, i) => {
        if (i !== idx) return l;
        const cov = Number(partById[l.part_id || ""]?.coverage_m2) || 0;
        if (mode === "m2") return { ...l, qty_packs: null };
        const packs = cov > 0 ? Math.ceil((Number(l.qty_m2) || 0) / cov - 1e-9) : 0;
        return { ...l, qty_packs: packs, qty_m2: m2FromPacks(packs, cov) };
      })
    );
  }

  function removeLine(idx: number) {
    setLineItems((prev) => prev.filter((_, i) => i !== idx));
  }

  const isSupplyOnly = form.job_type === "SUPPLY ONLY";
  // Supply only quotes: the picking slip opens straight from the quote (saved first so it picks up the latest lines).
  const [openingSlip, setOpeningSlip] = useState(false);
  async function openSupplyPickingSlip() {
    if (!project) return;
    setOpeningSlip(true);
    try {
      if (dirty) await save();
      const res = await fetch("/api/quotes/supply-order", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ project_id: project.id }) });
      const j = await res.json().catch(() => ({}));
      if (!res.ok || !j.work_order_id) {
        alert(j.error || "Couldn't open the picking slip.");
        return;
      }
      router.push(`/dashboard/work-orders/${j.work_order_id}/picking-slip`);
    } finally {
      setOpeningSlip(false);
    }
  }

  // Every customer can carry a standing discount % on their record — this was being
  // captured but never actually applied to the quote math. Now it comes straight off
  // the line items, on top of (and separate from) any manual discount/markup below.
  // Contacts used before for this customer (past quotes + the customer's own contact), so they can be picked instead of retyped.
  type SavedContact = { name: string; phone: string; email: string };
  const [savedContacts, setSavedContacts] = useState<SavedContact[]>([]);
  useEffect(() => {
    let cancelled = false;
    if (!form.customer_id) {
      setSavedContacts([]);
      return;
    }
    Promise.all([
      supabase
        .from("projects")
        .select("contact_name, contact_phone, contact_email, created_at")
        .eq("customer_id", form.customer_id)
        .order("created_at", { ascending: false })
        .limit(60),
      supabase.from("customer_contacts").select("name, phone, email").eq("customer_id", form.customer_id),
    ]).then(([{ data }, oc]: any[]) => {
        if (cancelled) return;
        const seen = new Set<string>();
        const list: SavedContact[] = [];
        const add = (name?: string | null, phone?: string | null, email?: string | null) => {
          const c = { name: (name || "").trim(), phone: (phone || "").trim(), email: (email || "").trim() };
          if (!c.name && !c.phone && !c.email) return;
          const key = `${c.name}|${c.phone}|${c.email}`.toLowerCase();
          if (seen.has(key)) return;
          seen.add(key);
          list.push(c);
        };
        ((data ?? []) as any[]).forEach((r) => add(r.contact_name, r.contact_phone, r.contact_email));
        const cust = customerList.find((x) => x.id === form.customer_id) as any;
        add(cust?.contact_name, cust?.contact_phone, cust?.contact_email);
        ((oc?.error ? [] : oc?.data ?? []) as any[]).forEach((r) => add(r.name, r.phone, r.email));
        setSavedContacts(list);
        // New quote with nothing typed yet: start with the most recently used contact.
        // Not for Cash Sale / Website Sales: each quote there is a different person, so it starts empty.
        if (!project && list.length > 0 && !isCashCustomer(cust?.name)) {
          setForm((f) => (f.contact_name || f.contact_phone || f.contact_email ? f : { ...f, contact_name: list[0].name, contact_phone: list[0].phone, contact_email: list[0].email }));
        }
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form.customer_id]);

  const selectedCustomer = customerList.find((c) => c.id === form.customer_id);
  const customerDiscountPct = selectedCustomer?.discount_pct || 0;

  // Builder contract pricing: the selected customer's own $/m² list (Customers › Contract pricing).
  const [contractAll, setContractAll] = useState<ContractRate[]>([]);
  useEffect(() => {
    let cancelled = false;
    if (!form.customer_id) {
      setContractAll([]);
      return;
    }
    supabase
      .from("customer_contract_rates")
      .select("*")
      .eq("customer_id", form.customer_id)
      .eq("archived", false)
      .then(({ data, error }) => {
        // Table missing (migration 0090 not run yet) = no contract pricing.
        if (!cancelled) setContractAll(error ? [] : ((data ?? []) as ContractRate[]));
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form.customer_id]);
  const contractLines = useMemo(() => activeRates(contractAll, form.entry_date), [contractAll, form.entry_date]);
  const contractSetDate = activeRateDate(contractAll, form.entry_date);
  const contractOn = !isSupplyOnly && contractLines.length > 0;
  function pickContract(idx: number, value: string) {
    if (value === "__std") {
      updateLine(idx, { _std: true, part_id: "", contract_rate_id: null, contract_rate: null, contract_description: null });
      return;
    }
    const r = contractAll.find((x) => x.id === value);
    if (!r) {
      updateLine(idx, { part_id: "", contract_rate_id: null, contract_rate: null, contract_description: null });
      return;
    }
    updateLine(idx, {
      _std: false,
      part_id: r.part_id || "",
      contract_rate_id: r.id,
      contract_rate: Number(r.rate_per_m2) || 0,
      contract_description: r.builder_description,
    });
  }

  const computedLines = lineItems.map((l) => {
    const part = pricedPart(partById[l.part_id || ""], l);
    const c = computeLine(part, l.qty_m2, form.price_tier || null, isSupplyOnly ? null : l.contract_rate);
    const tierMissing = isSupplyOnly && !!part && tierPriceMissing(part, form.price_tier || null);
    const grossCharge = isSupplyOnly ? c.supplyOnlyCharge : c.supplyInstallCharge;
    const discountAmount = grossCharge * (customerDiscountPct / 100);
    return { ...l, ...c, grossCharge, discountAmount, tierMissing };
  });
  const mainLines = computedLines.filter((l) => !l.option_key);
  // Costs cover the main quote plus any option the customer has accepted (ticked "Accepted").
  const costLines = computedLines.filter((l) => !l.option_key || optAccepted.includes(l.option_key));
  const materialCost = costLines.reduce((s, l) => s + l.materialCost, 0);
  const travelTotal = travelOn ? travel.reduce((a, t) => a + (Number(t.amount) || 0), 0) : 0;
  const ncTotal = ncOn ? Number(ncAmount) || 0 : 0;
  const labourCost = (isSupplyOnly ? 0 : costLines.reduce((s, l) => s + l.labourCost, 0)) + travelTotal + ncTotal;
  const chargeBeforeMarkup = mainLines.reduce((s, l) => s + l.grossCharge, 0);
  const customerDiscountTotal = Math.round(mainLines.reduce((s, l) => s + l.discountAmount, 0) * 100) / 100;
  // Per-option totals (customer discount applies; the flat discount/markup above is main-quote only).
  const optionTotals = Object.fromEntries(
    optionKeys.map((k) => {
      const ls = computedLines.filter((l) => l.option_key === k);
      const lineSub = ls.reduce((a, l) => a + l.grossCharge - l.discountAmount, 0);
      const adjIn = Number(optAdjText[k]) || 0;
      const adj = (optAdjMode[k] ?? "amount") === "percent" ? Math.round(lineSub * adjIn) / 100 : adjIn;
      const sub = lineSub + adj;
      return [k, { lineSub, adj, sub, gst: sub * 0.1, total: sub * 1.1, cost: ls.reduce((a, l) => a + l.materialCost + (isSupplyOnly ? 0 : l.labourCost), 0) }];
    })
  );
  const adjustmentAmount =
    adjustMode === "percent" ? Math.round(chargeBeforeMarkup * (adjustPercent / 100) * 100) / 100 : Number(form.quote_markup || 0);
  // The customer pays for travel: it is folded into the price (like a markup), never shown as a line.
  const subtotal = chargeBeforeMarkup - customerDiscountTotal + adjustmentAmount + travelTotal + ncTotal;
  const gst = subtotal * 0.1;
  const total = subtotal + gst;
  // Round the total (inc GST): work out the dollar adjustment that lands the total on a target, and put it in the adjustment box.
  const [targetText, setTargetText] = useState("");
  function setTotalTo(target: number) {
    if (!(target > 0)) return;
    // Rounds the Total payable: the main quote plus any ACCEPTED options (the few cents land in the main adjustment).
    const base = subtotal + acceptedOptSub - adjustmentAmount;
    // Check against the exact figure every quote view shows, (subtotal + adjustment) x 1.1, with no early rounding:
    // the line charges can carry fractions of a cent, so a check on a rounded subtotal could pass and still show 1c out.
    const want = Math.round(target * 100);
    const lands = (a: number) => Math.round((base + a) * 1.1 * 100) === want;
    const ideal = Math.round((target / 1.1 - base) * 100);
    let adj: number | null = null;
    // A whole-cent adjustment first, nearest to the ideal, so the box shows a tidy figure.
    for (const k of [0, 1, -1, 2, -2, 3, -3, 4, -4, 5, -5]) {
      if (lands((ideal + k) / 100)) {
        adj = (ideal + k) / 100;
        break;
      }
    }
    // GST at 10% steps the total by 1.1 cents, so about 1 total in 11 can't be reached with whole cents.
    // Then use fractions of a cent (needs migration 0122; before it is run the database keeps 2 decimals).
    if (adj === null) adj = Math.round((target / 1.1 - base) * 10000) / 10000;
    setAdjustMode("amount");
    setMarkupText(adj ? String(adj) : "");
    setForm({ ...form, quote_markup: adj });
  }
  const acceptedSubForProfit = optionKeys.filter((k) => optAccepted.includes(k)).reduce((a, k) => a + optionTotals[k].sub, 0);
  const profitRevenue = subtotal + acceptedSubForProfit;
  const profit = profitRevenue - materialCost - labourCost;
  const marginPct = profitRevenue ? (profit / profitRevenue) * 100 : 0;
  // Total m² to be installed (stock items only: delivery fees, labour and other non-stock lines are not counted). Internal reference.
  const stockM2 = (ls: typeof computedLines) => ls.reduce((a, l) => a + (partById[l.part_id || ""]?.is_stock_item === false ? 0 : Number(l.qty_m2) || 0), 0);
  const installedM2 = stockM2(costLines);
  const optionsM2 = stockM2(computedLines.filter((l) => l.option_key && !optAccepted.includes(l.option_key)));
  const acceptedOptKeys = optionKeys.filter((k) => optAccepted.includes(k));
  const acceptedOptSub = acceptedOptKeys.reduce((a, k) => a + optionTotals[k].sub, 0);
  const grandTotal = (subtotal + acceptedOptSub) * 1.1;

  async function save(silent = false) {
    if (!form.customer_id) {
      if (!silent) setError("Please select a customer.");
      return;
    }
    if (savingRef.current) return;
    savingRef.current = true;
    setSavedSnap(snapshot);
    setSaving(true);
    setError(null);

    const payload = {
      customer_id: form.customer_id,
      contact_name: form.contact_name || null,
      contact_phone: form.contact_phone || null,
      contact_email: form.contact_email || null,
      // Site supervisor needs migration 0124; only sent when used (or already present) so saving still works before it is run.
      ...(hasSupervisor(form) || project?.site_supervisor_name !== undefined ? supervisorPatch(form) : {}),
      // Customer PO needs migration 0125; only sent when used (or already present) so saving still works before it is run.
      ...(form.customer_po.trim() || project?.customer_po !== undefined ? { customer_po: form.customer_po.trim() || null } : {}),
      job_type: form.job_type,
      category: form.category || null,
      outcome: form.outcome,
      // Lost reason needs migration 0107; only sent when used (or already present) so saving still works before it is run.
      ...(form.lost_reason || form.lost_note.trim() || project?.lost_reason !== undefined
        ? { lost_reason: form.lost_reason || null, lost_note: form.lost_note.trim() || null }
        : {}),
      lot_no: form.lot_no || null,
      address: form.address || null,
      suburb: form.suburb || null,
      entry_date: form.entry_date,
      notes: form.notes || null,
      // Contractor notes need migration 0074; only sent when used (or already present) so saving still works before it is run.
      ...(form.contractor_notes.trim() || project?.contractor_notes !== undefined ? { contractor_notes: form.contractor_notes.trim() || null } : {}),
      // Internal notes need migration 0082; only sent when used (or already present) so saving still works before it is run.
      ...(form.internal_notes.trim() || project?.internal_notes !== undefined ? { internal_notes: form.internal_notes.trim() || null } : {}),
      // 4 decimals so a rounded total stays exact (migration 0122); a 2-decimal column just rounds it.
      quote_markup: Math.round((adjustmentAmount + travelTotal + ncTotal) * 10000) / 10000,
      show_qty_on_quote: form.show_qty_on_quote,
      // Needs migration 0099; only sent when ticked (or already present) so saving works before it is run.
      ...(form.show_prices_on_quote || project?.show_prices_on_quote !== undefined ? { show_prices_on_quote: form.show_prices_on_quote } : {}),
      price_tier: form.job_type === "SUPPLY ONLY" && form.price_tier ? form.price_tier : null,
      // Only sent when options are in use, so quotes still save before the option columns exist.
      ...(optionKeys.length > 0 || project?.option_titles || project?.option_accepted?.length
        ? { option_titles: optTitles, option_accepted: optAccepted.filter((k) => optionKeys.includes(k)) }
        : {}),
      // Travel allowance needs migration 0072; only sent once used (or already present).
      ...(travelOn || project?.travel_allowance
        ? { travel_allowance: travelOn ? travel.filter((t) => Number(t.amount)).map((t) => ({ note: t.note.trim(), amount: Number(t.amount) })) : [] }
        : {}),
      // Non-compliance fee needs migration 0075; only sent once used (or already present).
      ...(ncOn || project?.non_compliance_fee
        ? { non_compliance_fee: ncOn && ncTotal > 0 ? { note: ncNote.trim(), amount: ncTotal } : null }
        : {}),
      // Option adjustments need migration 0070; only sent once used (or already present) so saving still works before it is run.
      ...(optionKeys.some((k) => optionTotals[k].adj) || project?.option_adjust
        ? { option_adjust: Object.fromEntries(optionKeys.map((k) => [k, optionTotals[k].adj]).filter(([, v]) => v)) }
        : {}),
    };

    let projectId = project?.id;
    let quoteNumberForLabel = project?.quote_number;

    if (isNew) {
      const { data, error: insertErr } = await supabase.from("projects").insert(payload).select().single();
      if (insertErr || !data) {
        setError(
          insertErr && /site_supervisor/.test(insertErr.message)
            ? "Not saved: the site supervisor needs database update 0124 run first."
            : insertErr && /customer_po/.test(insertErr.message)
              ? "Not saved: the Customer PO needs database update 0125 run first."
              : insertErr?.message || "Failed to create quote."
        );
        setSaving(false);
        savingRef.current = false;
        setSavedSnap("");
        return;
      }
      projectId = data.id;
      quoteNumberForLabel = data.quote_number;
      if (prefill?.siteVisit) {
        await supabase.from("site_visits").update({ project_id: data.id, status: "Quoted" }).eq("id", prefill.siteVisit.id);
      }
      if (crmEnabled) {
        // Every new quote gets a CRM file (or joins the site visit's file) with follow-up calls.
        const { data: au } = await supabase.auth.getUser();
        const cust = customerList.find((c) => c.id === form.customer_id);
        if (au.user) {
          await ensureLead(
            supabase,
            {
              projectId: data.id,
              siteVisitId: prefill?.siteVisit?.id ?? null,
              customerId: form.customer_id || null,
              name: cust?.name || null,
              phone: (cust as any)?.contact_phone || null,
              email: (cust as any)?.contact_email || null,
              address: form.address,
              suburb: form.suburb,
              from: `quote Q${data.quote_number}`,
            },
            au.user.id
          );
        }
      }
    } else {
      const { error: updateErr } = await supabase.from("projects").update(payload).eq("id", projectId);
      if (updateErr) {
        setError(
          /site_supervisor/.test(updateErr.message)
            ? "Not saved: the site supervisor needs database update 0124 run first."
            : /customer_po/.test(updateErr.message)
              ? "Not saved: the Customer PO needs database update 0125 run first."
              : updateErr.message
        );
        setSaving(false);
        savingRef.current = false;
        setSavedSnap("");
        return;
      }
      savedPo.current = form.customer_po.trim();
      if (!sameSupervisor(savedSupervisor.current, form)) {
        await syncSupervisorToWorkOrders(supabase, projectId!, savedSupervisor.current, form);
        savedSupervisor.current = supervisorFrom(supervisorPatch(form));
      }
      // Clear existing lines, then re-insert the current set (simplest way to keep this in sync).
      await supabase.from("project_lines").delete().eq("project_id", projectId);
    }

    const rowsToInsert = lineItems
      .filter((l) => l.part_id)
      .map((l, idx) => ({
        project_id: projectId,
        part_id: l.part_id,
        qty_m2: Number(l.qty_m2) || 0,
        // Only sent once migration 0128 is run, so quotes still save before it.
        ...(qtyColOk
          ? {
              qty_packs:
                form.job_type === "SUPPLY ONLY" && l.qty_packs != null && Number(partById[l.part_id || ""]?.coverage_m2) > 0
                  ? Math.max(0, Math.round(Number(l.qty_packs) || 0))
                  : null,
            }
          : {}),
        note: l.note || null,
        sort_order: idx,
        ...(l.option_key ? { option_key: l.option_key } : {}),
        // Only sent for contract lines, so normal quotes still save before migration 0090 is run.
        ...(l.contract_rate_id || hasContractRate(l.contract_rate)
          ? { contract_rate_id: l.contract_rate_id || null, contract_rate: Number(l.contract_rate) || 0, contract_description: l.contract_description || null }
          : {}),
        // Keep the prices the customer was quoted (migration 0108); dropped if the line's product was changed.
        ...(lineSnapshot(l) ? { price_snapshot: lineSnapshot(l) } : {}),
      }));

    if (rowsToInsert.length > 0) {
      const { error: linesErr } = await supabase.from("project_lines").insert(rowsToInsert);
      if (linesErr) {
        setError(linesErr.message);
        setSaving(false);
        savingRef.current = false;
        setSavedSnap("");
        return;
      }
    }

    setSaving(false);
    savingRef.current = false;
    const customerName = customerList.find((c) => c.id === form.customer_id)?.name || "—";
    if (!silent) {
      logAudit(supabase, {
        eventType: isNew ? "create" : "update",
        entityType: "quote",
        entityId: projectId,
        entityLabel: `Q${quoteNumberForLabel} — ${customerName}`,
      });
    }
    // Outcome changed on an unlocked quote: record it like the locked-quote Outcome box does, so the
    // Lost & cancelled report knows when (and by whom) it was marked.
    if (!isNew && form.outcome !== loggedOutcome.current) {
      const prev = loggedOutcome.current || "Open";
      loggedOutcome.current = form.outcome;
      logAudit(supabase, {
        eventType: "update",
        entityType: "quote",
        entityId: projectId,
        entityLabel: `Q${quoteNumberForLabel} — ${customerName}`,
        details: `Outcome ${prev} → ${form.outcome}${(form.outcome === "Lost" || form.outcome === "Cancelled") && form.lost_reason ? ` (${form.lost_reason})` : ""}`,
      });
    }
    // Staff just marked the quote Accepted: tell all admin and office users.
    if (form.outcome === "Accepted" && project?.outcome !== "Accepted") {
      fetch("/api/quotes/accepted", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ project_id: projectId }),
      }).catch(() => {});
    }
    if (silent) return;
    router.push(`/dashboard/quotes/${projectId}`);
    router.refresh();
  }
  saveRef.current = save;

  const dirty = snapshot !== savedSnap;
  // Emailed / accepted quotes are locked to keep what the customer saw; only the outcome can change (saveOutcome).
  const locked = !isNew && !unlocked && (!!emailedInfo || !!project?.accepted_at || project?.outcome === "Superseded");

  // Outcome and lost reason on a locked quote: saved straight away, nothing else on the quote is touched.
  const [outcomeMsg, setOutcomeMsg] = useState("");
  /** Last outcome recorded in the change history, so a save only logs a real change. */
  const loggedOutcome = useRef<string | undefined>(project?.outcome);
  async function saveOutcome(next: { outcome: string; lost_reason: string; lost_note: string }) {
    if (!project) return;
    const prevOutcome = form.outcome;
    setForm((f) => ({ ...f, ...next, outcome: next.outcome as Project["outcome"] }));
    setOutcomeMsg("Saving...");
    const patch: Record<string, unknown> = { outcome: next.outcome };
    if (next.lost_reason || next.lost_note.trim() || project.lost_reason !== undefined) {
      patch.lost_reason = next.lost_reason || null;
      patch.lost_note = next.lost_note.trim() || null;
    }
    const { error } = await supabase.from("projects").update(patch).eq("id", project.id);
    if (error) {
      setOutcomeMsg(/lost_/.test(error.message) ? "Not saved: the lost reason needs database update 0107 run first." : error.message);
      return;
    }
    setOutcomeMsg("Saved");
    loggedOutcome.current = next.outcome;
    if (next.outcome !== prevOutcome) {
      logAudit(supabase, {
        eventType: "update",
        entityType: "quote",
        entityId: project.id,
        entityLabel: quoteLabel(project as any),
        details: `Outcome ${prevOutcome} → ${next.outcome}${(next.outcome === "Lost" || next.outcome === "Cancelled") && next.lost_reason ? ` (${next.lost_reason})` : ""}`,
      });
      if (next.outcome === "Accepted") {
        fetch("/api/quotes/accepted", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ project_id: project.id }) }).catch(() => {});
      }
    }
  }
  // After a locked-quote outcome save, treat the form as saved so no full save or "unsaved changes" warning follows.
  useEffect(() => {
    if (locked && outcomeMsg === "Saved") setSavedSnap(snapshot);
  }, [locked, outcomeMsg, snapshot]);

  // Site supervisor: usually only known once the job is won, so it can be changed on a locked quote too (saved
  // straight away, like the outcome). It is not on the customer's quote; it goes onto the work order.
  const [supMsg, setSupMsg] = useState("");
  async function saveSupervisor(next: { site_supervisor_name: string; site_supervisor_phone: string; site_supervisor_email: string }) {
    if (!project) return;
    if (sameSupervisor(savedSupervisor.current, next)) return;
    setSupMsg("Saving...");
    const { error } = await supabase.from("projects").update(supervisorPatch(next)).eq("id", project.id);
    if (error) {
      setSupMsg(/site_supervisor/.test(error.message) ? "Not saved: the site supervisor needs database update 0124 run first." : error.message);
      return;
    }
    await syncSupervisorToWorkOrders(supabase, project.id, savedSupervisor.current, next);
    savedSupervisor.current = supervisorFrom(supervisorPatch(next));
    setSupMsg("Saved");
  }
  useEffect(() => {
    if (locked && supMsg === "Saved") setSavedSnap(snapshot);
  }, [locked, supMsg, snapshot]);

  const supervisorFields = (direct: boolean) => {
    const cur = { site_supervisor_name: form.site_supervisor_name, site_supervisor_phone: form.site_supervisor_phone, site_supervisor_email: form.site_supervisor_email };
    const blurSave = (field: keyof typeof cur) => (e: React.FocusEvent<HTMLInputElement>) => {
      if (direct) saveSupervisor({ ...cur, [field]: e.target.value });
    };
    return (
      <div className="grid gap-4 rounded-xl border border-blue-200 bg-blue-50 p-4 sm:col-span-3 sm:grid-cols-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2 sm:col-span-3">
          <p className="text-sm">
            <span className="font-bold">Site supervisor</span>{" "}
            <span className="text-xs text-[var(--muted)]">· who the contractor deals with on site · copied to the work order · not on the customer&apos;s quote</span>
          </p>
          {supMsg && (
            <span className={`text-sm ${supMsg === "Saved" ? "text-[var(--bb-good)]" : supMsg === "Saving..." ? "text-[var(--muted)]" : "text-[var(--bb-bad)]"}`}>{supMsg}</span>
          )}
        </div>
        {savedContacts.length > 0 && (
          <label className="flex flex-col gap-1 text-sm sm:col-span-3">
            Pick a saved contact
            <select
              className="rounded-lg border border-[var(--border)] px-3 py-2"
              value=""
              onChange={(e) => {
                const c = savedContacts[Number(e.target.value)];
                if (!c) return;
                const next = { site_supervisor_name: c.name, site_supervisor_phone: c.phone, site_supervisor_email: c.email };
                setForm((f) => ({ ...f, ...next }));
                if (direct) saveSupervisor(next);
              }}
            >
              <option value="">Choose from this customer&apos;s contacts…</option>
              {savedContacts.map((c, i) => (
                <option key={i} value={i}>
                  {[c.name || "(no name)", c.phone, c.email].filter(Boolean).join(" · ")}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="flex flex-col gap-1 text-sm">
          Supervisor name
          <input
            className="rounded-lg border border-[var(--border)] bg-white px-3 py-2"
            value={form.site_supervisor_name}
            onChange={(e) => setForm({ ...form, site_supervisor_name: e.target.value })}
            onBlur={blurSave("site_supervisor_name")}
          />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="flex items-center justify-between gap-2">Supervisor phone <CallLink phone={form.site_supervisor_phone} /></span>
          <input
            type="tel"
            className="rounded-lg border border-[var(--border)] bg-white px-3 py-2"
            value={form.site_supervisor_phone}
            onChange={(e) => setForm({ ...form, site_supervisor_phone: e.target.value })}
            onBlur={blurSave("site_supervisor_phone")}
          />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          Supervisor email
          <input
            type="email"
            className="rounded-lg border border-[var(--border)] bg-white px-3 py-2"
            value={form.site_supervisor_email}
            onChange={(e) => setForm({ ...form, site_supervisor_email: e.target.value })}
            onBlur={blurSave("site_supervisor_email")}
          />
        </label>
      </div>
    );
  };

  // Customer PO (the builder's order number): saved straight away on a locked quote, as POs often arrive after acceptance.
  const savedPo = useRef((project?.customer_po || "").trim());
  async function saveCustomerPo(value: string) {
    if (!project) return;
    const v = value.trim();
    if (v === savedPo.current) return;
    setOutcomeMsg("Saving...");
    const { error } = await supabase.from("projects").update({ customer_po: v || null }).eq("id", project.id);
    if (error) {
      setOutcomeMsg(/customer_po/.test(error.message) ? "Not saved: the Customer PO needs database update 0125 run first." : error.message);
      return;
    }
    savedPo.current = v;
    setOutcomeMsg("Saved");
  }
  const customerPoField = (direct: boolean) => (
    <label className="flex flex-col gap-1 text-sm font-semibold text-amber-900">
      Customer PO #
      <input
        className="rounded-lg border-2 border-amber-300 bg-amber-50 px-3 py-2 font-semibold"
        style={{ color: "var(--text)" }}
        placeholder="Builder's order number"
        value={form.customer_po}
        onChange={(e) => setForm({ ...form, customer_po: e.target.value })}
        onBlur={(e) => direct && saveCustomerPo(e.target.value)}
      />
    </label>
  );

  const outcomeFields = (direct: boolean) => {
    const set = (patch: Partial<{ outcome: string; lost_reason: string; lost_note: string }>) => {
      const next = { outcome: form.outcome as string, lost_reason: form.lost_reason, lost_note: form.lost_note, ...patch };
      if (direct) saveOutcome(next);
      else setForm({ ...form, ...next, outcome: next.outcome as Project["outcome"] });
    };
    return (
      <>
        <label className="flex flex-col gap-1 text-sm">
          Outcome
          <select className="rounded-lg border border-[var(--border)] px-3 py-2" value={form.outcome} onChange={(e) => set({ outcome: e.target.value })}>
            {OUTCOMES.map((o) => (
              <option key={o}>{o}</option>
            ))}
          </select>
        </label>
        {(form.outcome === "Lost" || form.outcome === "Cancelled") && (
          <>
            <label className="flex flex-col gap-1 text-sm">
              {form.outcome === "Lost" ? "Reason lost (if known)" : "Reason cancelled (if known)"}
              <select className="rounded-lg border border-[var(--border)] px-3 py-2" value={form.lost_reason} onChange={(e) => set({ lost_reason: e.target.value })}>
                <option value="">Not known</option>
                {(form.outcome === "Lost" ? (LOST_REASONS as readonly string[]) : (CANCEL_REASONS as readonly string[])).map((r) => (
                  <option key={r}>{r}</option>
                ))}
                {/* A reason saved under the other outcome stays visible until it's changed. */}
                {form.lost_reason && !(form.outcome === "Lost" ? (LOST_REASONS as readonly string[]) : (CANCEL_REASONS as readonly string[])).includes(form.lost_reason) && (
                  <option>{form.lost_reason}</option>
                )}
              </select>
            </label>
            <label className="flex flex-col gap-1 text-sm">
              {form.outcome === "Lost" ? "Lost note" : "Cancelled note"}
              <input
                className="rounded-lg border border-[var(--border)] px-3 py-2"
                placeholder={form.outcome === "Lost" ? "e.g. beaten by $1,100" : "e.g. owner sold the house"}
                value={form.lost_note}
                onChange={(e) => setForm({ ...form, lost_note: e.target.value })}
                onBlur={(e) => direct && e.target.value !== (project?.lost_note || "") && set({ lost_note: e.target.value })}
              />
            </label>
          </>
        )}
      </>
    );
  };

  useEffect(() => {
    if (isNew || !dirty || saving || locked) return;
    const t = setTimeout(() => saveRef.current(true), 2500);
    return () => clearTimeout(t);
  }, [snapshot, dirty, saving, isNew, locked]);
  useEffect(() => {
    if (isNew || !dirty) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty, isNew]);


  useEffect(() => {
    if (isNew || !project) return;
    supabase
      .from("projects")
      .select("id, revision_letter, outcome")
      .eq("quote_number", project.quote_number)
      .then(({ data, error }) => {
        if (!error && data) setVersions((data as any[]).sort((a, b) => String(a.revision_letter || "").localeCompare(String(b.revision_letter || ""))));
      });
  }, [isNew, project?.id]);

  async function reviseQuote() {
    if (!project) return;
    if (dirty) await save();
    if (!confirm(`Create a new version of ${quoteLabel(project)}? The old version stays as it was sent, and its link will point customers to the new one.`)) return;
    setRevising(true);
    setError("");
    try {
      const res = await fetch("/api/quotes/revise", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: project.id }) });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Could not create the revision");
        return;
      }
      router.push(`/dashboard/quotes/${data.id}`);
      router.refresh();
    } catch {
      setError("Could not create the revision");
    } finally {
      setRevising(false);
    }
  }

  async function toggleArchive() {
    if (!project) return;
    if (!project.archived && !confirm(`Archive quote ${quoteLabel(project)}?`)) return;
    await supabase.from("projects").update({ archived: !project.archived }).eq("id", project.id);
    logAudit(supabase, {
      eventType: project.archived ? "update" : "delete",
      entityType: "quote",
      entityId: project.id,
      entityLabel: quoteLabel(project),
      details: project.archived ? "Restored" : "Archived",
    });
    router.push("/dashboard/quotes");
    router.refresh();
  }

  const lineTable = (optKey: string | null) => (
        <div className="mt-3 overflow-x-auto rounded-xl border border-[var(--border)]">
          <table className="w-full whitespace-nowrap text-sm">
            <thead className="bg-[#f2f0ec] text-left text-xs uppercase text-[var(--muted)]">
              <tr>
                <th className="px-3 py-2">Product</th>
                <th className="px-3 py-2">{isSupplyOnly && qtyColOk ? "Quantity" : "Qty (m²)"}</th>
                <th className="px-3 py-2">Packs</th>
                <th className="px-3 py-2 text-right">Price</th>
                <th className="px-3 py-2">Note</th>
                <th className="px-3 py-2 text-right">Charge</th>
                <th className="px-3 py-2 text-right">Cust. discount</th>
                <th className="px-3 py-2"></th>
              </tr>
            </thead>
            <tbody>
              {computedLines.map((l, idx) =>
                (l.option_key ?? null) !== optKey ? null : (
                <tr key={idx} className="border-t border-[var(--border)]">
                  <td className="px-3 py-2">
                    {(contractOn && !l._std) || l.contract_rate_id ? (
                      <div className="w-[26rem]">
                        <select
                          className="w-full rounded-lg border border-orange-300 bg-orange-50 px-2 py-1.5 font-medium text-orange-900 dark:border-orange-800 dark:bg-orange-950/40 dark:text-orange-200"
                          value={l.contract_rate_id || ""}
                          onChange={(e) => pickContract(idx, e.target.value)}
                        >
                          <option value="">Select contract line…</option>
                          {l.contract_rate_id && !contractLines.some((r) => r.id === l.contract_rate_id) && (
                            <option value={l.contract_rate_id}>{l.contract_description || "Contract line"} (earlier rate)</option>
                          )}
                          {contractLines.map((r) => (
                            <option key={r.id} value={r.id}>
                              {r.builder_description} — {fmtCurrency(Number(r.rate_per_m2) || 0)}/m²
                            </option>
                          ))}
                          <option value="__std">Other product (normal price)…</option>
                        </select>
                        <div className="mt-0.5 whitespace-normal text-[11px] text-[var(--muted)]">
                          {l.part_id && partById[l.part_id]
                            ? `→ ${partById[l.part_id].name} (stock, packs & installer rate)`
                            : l.contract_rate_id
                            ? "⚠ No Inventory item linked — set one in Contract pricing"
                            : "Builder's wording shows on the quote; the linked Inventory item drives stock and the work order"}
                        </div>
                      </div>
                    ) : (
                      <>
                        <PartPicker
                          className="w-[26rem]"
                          parts={parts.filter((p) => !supplierPick || p.supplier_id === supplierPick || p.id === l.part_id)}
                          value={l.part_id || null}
                          onChange={(id) => pickPart(idx, id || "")}
                          placeholder="Select product — type to search…"
                        />
                        {contractOn && l._std && (
                          <button type="button" onClick={() => updateLine(idx, { _std: false, part_id: "" })} className="mt-0.5 text-[11px] text-accent hover:underline">
                            ← Use a contract line
                          </button>
                        )}
                      </>
                    )}
                  </td>
                  <td className="px-3 py-2">
                    {(() => {
                      const part = partById[l.part_id || ""];
                      const cov = Number(part?.coverage_m2) || 0;
                      const canQty = isSupplyOnly && qtyColOk && cov > 0;
                      // Qty when chosen, or by default on a new empty line (undefined = never set; null = m² chosen / older line).
                      const byQty = canQty && (l.qty_packs != null || (l.qty_packs === undefined && !(Number(l.qty_m2) > 0)));
                      return (
                        <div className="w-32">
                          {canQty && (
                            <div className="mb-1 inline-flex overflow-hidden rounded-md border border-[var(--border)] text-[11px]" role="group" aria-label="Enter by">
                              <button
                                type="button"
                                onClick={() => setLineMode(idx, "qty")}
                                aria-pressed={byQty}
                                className={`px-2 py-0.5 ${byQty ? "bg-accent font-semibold text-white" : "text-[var(--muted)]"}`}
                              >
                                Qty
                              </button>
                              <button
                                type="button"
                                onClick={() => setLineMode(idx, "m2")}
                                aria-pressed={!byQty}
                                className={`px-2 py-0.5 ${!byQty ? "bg-accent font-semibold text-white" : "text-[var(--muted)]"}`}
                              >
                                m²
                              </button>
                            </div>
                          )}
                          {byQty ? (
                            <>
                              <div className="flex items-center gap-1.5">
                                <input
                                  type="number"
                                  step="1"
                                  min="0"
                                  aria-label={`Number of ${unitLabel(part?.pack_unit, 2)}`}
                                  className="w-20 rounded-lg border border-[var(--border)] px-2 py-1.5"
                                  value={l.qty_packs ?? 0}
                                  onChange={(e) => {
                                    const n = Math.max(0, Math.round(Number(e.target.value) || 0));
                                    updateLine(idx, { qty_packs: n, qty_m2: m2FromPacks(n, cov) });
                                  }}
                                />
                                <span className="text-xs text-[var(--muted)]">{unitLabel(part?.pack_unit, Number(l.qty_packs) || 0)}</span>
                              </div>
                              <div className="mt-0.5 whitespace-nowrap text-[10px] text-[var(--muted)]">
                                = {(Number(l.qty_m2) || 0).toLocaleString("en-AU", { maximumFractionDigits: 2 })} m²
                              </div>
                            </>
                          ) : (
                            <input
                              type="number"
                              step="0.01"
                              aria-label="m²"
                              className="w-24 rounded-lg border border-[var(--border)] px-2 py-1.5"
                              value={l.qty_m2}
                              onChange={(e) => updateLine(idx, { qty_m2: Number(e.target.value) })}
                            />
                          )}
                        </div>
                      );
                    })()}
                  </td>
                  <td className="px-3 py-2 font-mono text-[var(--muted)]">
                    {l.packs}
                    {Number(partById[l.part_id || ""]?.coverage_m2) > 0 && (
                      <div className="whitespace-nowrap font-sans text-[10px]">
                        {Number(partById[l.part_id || ""].coverage_m2).toLocaleString("en-AU", { maximumFractionDigits: 2 })} m² / pack
                      </div>
                    )}
                    {Number(partById[l.part_id || ""]?.pack_per_multi) > 0 && (
                      <div className="whitespace-nowrap font-sans text-[10px]">
                        {Number(partById[l.part_id || ""].pack_per_multi)} packs / multi
                        {Number(l.packs) > 0 && (
                          <span className="ml-1 font-semibold">
                            · {(Number(l.packs) / Number(partById[l.part_id || ""].pack_per_multi)).toLocaleString("en-AU", { maximumFractionDigits: 1 })} multis
                          </span>
                        )}
                      </div>
                    )}
                  </td>
                  <td className="px-3 py-2 text-right whitespace-nowrap">
                    {!isSupplyOnly && hasContractRate(l.contract_rate) ? (
                      <>
                        {fmtCurrency(Number(l.contract_rate) || 0)}
                        <span className="text-xs text-[var(--muted)]"> /m²</span>
                        <div className="text-[10px] font-semibold uppercase text-orange-700 dark:text-orange-300">Contract</div>
                      </>
                    ) : l.part_id && partById[l.part_id] ? (
                      <>
                        {fmtCurrency(
                          isSupplyOnly
                            ? supplyPackPrice(pricedPart(partById[l.part_id], l), form.price_tier || null)
                            : Number(pricedPart(partById[l.part_id], l).supply_install_rate_per_m2) || 0
                        )}
                        <span className="text-xs text-[var(--muted)]">{isSupplyOnly ? " /pack" : " /m²"}</span>
                      </>
                    ) : (
                      "—"
                    )}
                  </td>
                  <td className="px-3 py-2">
                    <textarea
                      rows={1}
                      ref={(el) => {
                        // Grow to fit every line of the note (a row-count guess used to hide the last line).
                        if (el) {
                          el.style.height = "auto";
                          el.style.height = `${el.scrollHeight + 2}px`;
                        }
                      }}
                      className="block w-[26rem] max-w-full resize-none overflow-hidden whitespace-normal rounded-lg border border-[var(--border)] px-2 py-1.5 leading-snug"
                      value={l.note || ""}
                      onChange={(e) => updateLine(idx, { note: e.target.value })}
                    />
                  </td>
                  <td className="px-3 py-2 text-right font-medium">
                    {fmtCurrency(l.grossCharge)}
                    {isSupplyOnly && l.part_id && partById[l.part_id] && (
                      <div className="text-xs font-normal text-[var(--muted)]">
                        {fmtCurrency(supplyPackPrice(pricedPart(partById[l.part_id], l), form.price_tier || null))}/pack · {tierLabel(form.price_tier || null)}
                      </div>
                    )}
                    {!isSupplyOnly && !hasContractRate(l.contract_rate) && l.part_id && partById[l.part_id] && l.grossCharge === 0 && (
                      <div className="text-xs font-normal text-amber-700">
                        $0 — set Coverage/pack and Supply+install/m² for this item in Inventory
                      </div>
                    )}
                    {l.tierMissing && (
                      <div className="text-xs font-normal text-amber-700">
                        No {tierLabel(form.price_tier).toLowerCase()} price set — using standard
                      </div>
                    )}
                  </td>
                  <td className="px-3 py-2 text-right text-[var(--muted)]">
                    {customerDiscountPct > 0 ? `-${fmtCurrency(l.discountAmount)}` : "—"}
                  </td>
                  <td className="px-3 py-2 text-right">
                    <button onClick={() => removeLine(idx)} className="text-[var(--muted)] hover:underline">
                      Remove
                    </button>
                  </td>
                </tr>
              )
              )}
            </tbody>
          </table>
        </div>
  );

  return (
    <div>
      <RatingWarning customerId={form.customer_id} override={(selectedCustomer as any)?.rating_override ?? null} enabled={isAdmin || crmEnabled} />
      <div className="flex items-center justify-between">
        <div>
          <Link href="/dashboard/quotes" className="text-sm text-[var(--muted)] hover:underline">
            &larr; Quotes
          </Link>
          <h1 className="mt-1 text-2xl font-bold">
            {isNew ? "New quote" : `Quote ${quoteLabel(project!)}`}
          </h1>
          {!isNew && (
            <p className={`mt-1 text-sm ${emailedInfo ? "text-green-700" : "text-[var(--muted)]"}`}>
              {emailedInfo
                ? `✓ Emailed${emailedInfo.to ? ` to ${emailedInfo.to}` : ""} on ${new Date(emailedInfo.at).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric" })}`
                : "Not emailed to the customer yet"}
              {emailedInfo && project!.view_count ? (
                <span className="ml-2 text-blue-700">
                  · 👀 Opened {project!.view_count} time{project!.view_count === 1 ? "" : "s"}
                  {project!.last_viewed_at ? `, last ${new Date(project!.last_viewed_at).toLocaleString("en-AU", { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}` : ""}
                </span>
              ) : emailedInfo ? (
                <span className="ml-2 text-[var(--muted)]">· Not opened yet</span>
              ) : null}
            </p>
          )}
        </div>
        <div className="flex items-center gap-3">
          {!isNew && project!.outcome !== "Superseded" && (
            <button
              onClick={reviseQuote}
              disabled={revising}
              className="rounded-lg border border-[var(--border)] px-4 py-2 text-sm font-medium hover:border-accent disabled:opacity-60"
            >
              {revising ? "Creating..." : "Revise quote"}
            </button>
          )}
          {!isNew && project!.outcome !== "Superseded" && (isAdmin || crmEnabled) && (
            <DuplicateUnitsButton
              projectId={project!.id}
              quoteLabel={quoteLabel(project!)}
              lotNo={form.lot_no || ""}
              address={form.address || ""}
              beforeOpen={async () => {
                if (dirty && !locked) await save(true);
              }}
            />
          )}
          {!isNew && isAdmin && (
            <button onClick={toggleArchive} className="text-sm text-[var(--muted)] hover:underline">
              {project!.archived ? "Restore" : "Archive"}
            </button>
          )}
          {!isNew && (
            <Link
              href={`/dashboard/quotes/${project!.id}/print`}
              className="rounded-lg border border-[var(--border)] px-4 py-2 text-sm font-medium hover:border-accent"
            >
              Print preview
            </Link>
          )}
          {!isNew && project!.share_token && (
            <button
              onClick={copyCustomerLink}
              className="rounded-lg border border-[var(--border)] px-4 py-2 text-sm font-medium hover:border-accent"
            >
              {linkCopied ? "Link copied!" : "Copy customer link"}
            </button>
          )}
          {!isNew && project!.share_token && (
            <button
              onClick={() => {
                setEmailOpen(true);
                setEmailSent(false);
                setEmailError("");
              }}
              className="rounded-lg border border-[var(--border)] px-4 py-2 text-sm font-medium hover:border-accent"
            >
              Email to customer
            </button>
          )}
          {!isNew && isSupplyOnly && (
            <button
              onClick={openSupplyPickingSlip}
              disabled={openingSlip}
              className="rounded-lg bg-orange-500 px-4 py-2 text-sm font-medium text-white hover:bg-orange-600 disabled:opacity-60"
              title="Pick the quote's products from the warehouse (no work order needed for supply only)"
            >
              {openingSlip ? "Opening..." : "Picking slip"}
            </button>
          )}
          {!isNew && !isSupplyOnly && form.outcome !== "Complete" && (
            <Link
              href={`/dashboard/work-orders/new?project_id=${project!.id}`}
              className={
                workOrders.length > 0
                  ? "rounded-lg border border-[var(--border)] px-4 py-2 text-sm font-medium hover:border-accent"
                  : "rounded-lg bg-orange-500 px-4 py-2 text-sm font-medium text-white hover:bg-orange-600"
              }
            >
              {workOrders.length > 0 ? "Create another work order" : "Create work order"}
            </Link>
          )}
          {!isNew && (isAdmin || crmEnabled) && (form.outcome === "Accepted" || form.outcome === "Complete") && (
            <Link
              href={`/dashboard/invoices/new?project_id=${project!.id}`}
              className="rounded-lg border border-[var(--border)] px-4 py-2 text-sm font-medium hover:border-accent"
            >
              Create invoice
            </Link>
          )}
          {!isNew && (
            <span className="text-xs text-[var(--muted)]">
              {saving ? "Saving..." : error ? "Not saved" : dirty ? "Unsaved changes" : "All changes saved"}
            </span>
          )}
          <button
            onClick={() => save()}
            disabled={saving}
            className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white disabled:opacity-60"
          >
            {saving ? "Saving..." : "Save quote"}
          </button>
        </div>
      </div>

      {!isNew && (isAdmin || crmEnabled) && <SiteUnitsPanel units={siteUnits} currentId={project!.id} />}

      {!isNew && workOrders.length > 0 && (
        <div className="mt-4 rounded-lg border border-orange-300 bg-orange-50 px-4 py-3">
          <p className="text-sm font-semibold text-orange-900">
            {workOrders.length === 1 ? "A work order has already been created for this quote" : `${workOrders.length} work orders have already been created for this quote`}
          </p>
          <ul className="mt-2 space-y-1.5">
            {workOrders.map((wo) => {
              const st = workOrderStatus(wo);
              const booked = shortDate(wo.entry_date);
              return (
                <li key={wo.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                  <Link href={`/dashboard/work-orders/${wo.id}`} className="font-medium text-orange-900 underline hover:text-orange-700">
                    {wo.wo_number}
                  </Link>
                  <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${st.cls}`}>{st.label}</span>
                  <span className="text-[var(--muted)]">
                    {wo.subcontractors?.name || "No contractor yet"}
                    {booked ? ` · Booked ${booked}` : ""}
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {!isNew && (
        <div className="mt-5 flex gap-1 border-b border-[var(--border)]">
          {([["details", "Quote"], ...(crmEnabled ? [["crm", "CRM"]] : []), ["visit", "Site visit"]] as [("details" | "crm" | "visit"), string][]).map(([k, label]) => (
            <button
              key={k}
              type="button"
              onClick={() => setTab(k)}
              className={`-mb-px border-b-2 px-4 py-2 text-sm font-medium ${tab === k ? "border-[var(--brand-gold-dark)] text-[#201f1c]" : "border-transparent text-[var(--muted)]"}`}
            >
              {label}
              {k === "visit" && (
                <span className={`ml-2 rounded-full px-2 py-0.5 text-[11px] font-bold ${siteVisits.some((v) => v.status === "Visited" || v.status === "Quoted") ? "sv-visited bg-green-100 text-green-800" : siteVisits.length ? "sv-booked bg-amber-100 text-amber-800" : "sv-none bg-[#efece5] text-[#6b6862]"}`}>
                  {siteVisits.some((v) => v.status === "Visited" || v.status === "Quoted") ? "Visited" : siteVisits.length ? "Booked" : "None"}
                </span>
              )}
            </button>
          ))}
        </div>
      )}
      {!isNew && tab === "visit" && (
        <div className="mt-5 space-y-3">
          {siteVisits.length === 0 ? (
            <div className="rounded-xl border border-[var(--border)] p-5 text-sm">
              <p className="font-medium">No site visit is linked to this quote.</p>
              <p className="mt-1 text-[var(--muted)]">If a visit was done for this job, open it in Site visits and link it to this quote. Or book a new one.</p>
              <a href={`/dashboard/site-visits/new?project_id=${project!.id}`} className="mt-3 inline-block rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white">Book a site visit</a>
            </div>
          ) : (
            siteVisits.map((v) => {
              const done = v.status === "Visited" || v.status === "Quoted";
              const cancelled = v.status === "Cancelled";
              const when = v.visit_date ? new Date(v.visit_date.slice(0, 10) + "T00:00:00").toLocaleDateString("en-AU", { weekday: "long", day: "numeric", month: "short", year: "numeric" }) : "No date";
              return (
                <div key={v.id} className="rounded-xl border border-[var(--border)] p-5">
                  <div className="flex flex-wrap items-center gap-3">
                    <span className={`rounded-full px-3 py-1 text-sm font-bold ${done ? "sv-visited bg-green-100 text-green-800" : cancelled ? "sv-cancelled bg-red-100 text-red-800" : "sv-booked bg-amber-100 text-amber-800"}`}>
                      {done ? "✓ Visited" : cancelled ? "Cancelled" : "Booked, not visited yet"}
                    </span>
                    <span className="font-semibold">Site visit #{v.visit_number}</span>
                    <span className="text-sm text-[var(--muted)]">{when}{v.visit_time ? ` at ${v.visit_time.slice(0, 5)}` : ""}{v.visit_type ? ` · ${v.visit_type}` : ""}</span>
                    <a href={`/dashboard/site-visits/${v.id}`} className="ml-auto text-sm text-accent hover:underline">Open site visit</a>
                  </div>
                  {v.notes && <p className="mt-3 whitespace-pre-wrap text-sm text-[var(--muted)]">{v.notes}</p>}
                </div>
              );
            })
          )}
        </div>
      )}
      {crmEnabled && !isNew && tab === "crm" && (
        <CrmPanel
          mode="record"
          seed={{
            projectId: project!.id,
            customerId: form.customer_id || null,
            name: selectedCustomer?.name || null,
            phone: (selectedCustomer as any)?.contact_phone || null,
            email: (selectedCustomer as any)?.contact_email || null,
            address: form.address,
            suburb: form.suburb,
            from: `quote ${quoteLabel(project!)}`,
          }}
        />
      )}

      {!isNew && versions.length > 1 && (
        <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
          <span className="text-[var(--muted)]">Versions:</span>
          {versions.map((v) => (
            <Link
              key={v.id}
              href={`/dashboard/quotes/${v.id}`}
              className={`rounded-full border px-3 py-0.5 ${v.id === project!.id ? "border-accent bg-accent text-white" : "border-[var(--border)] hover:border-accent"}`}
            >
              {quoteLabel({ quote_number: project!.quote_number, revision_letter: v.revision_letter })}
              {v.outcome === "Superseded" ? " (replaced)" : ""}
            </Link>
          ))}
        </div>
      )}
      {locked && (
        <div className="mt-3 rounded-lg px-4 py-3 text-sm" style={{ background: "#fff4d6", border: "1px solid #e8a50c", color: "#5a3d00" }}>
          {project!.outcome === "Superseded"
            ? "This version has been replaced by a newer one, so it is read-only. Open the latest version from the Versions bar above."
            : "This quote has already gone to the customer, so it is locked to keep what they saw. To change products or prices, press Revise quote: that makes a new version with its own link."}
          {(isAdmin || canUnlock) && project!.outcome !== "Superseded" && (
            <button onClick={() => setUnlocked(true)} className="ml-3 underline">
              Unlock for a small fix
            </button>
          )}
          {project!.outcome !== "Superseded" && !project!.accepted_at && (
            <div className="mt-2">
              {!manualOpen ? (
                <button onClick={() => setManualOpen(true)} className="font-semibold underline">
                  Customer accepted another way? Mark as accepted
                </button>
              ) : (
                <div className="flex flex-wrap items-center gap-2">
                  <select value={manualHow} onChange={(e) => setManualHow(e.target.value)} className="rounded border px-2 py-1" style={{ color: "var(--text)" }}>
                    {["Phone", "Email", "In person", "Text message"].map((h) => <option key={h}>{h}</option>)}
                  </select>
                  <input value={manualName} onChange={(e) => setManualName(e.target.value)} placeholder="Who accepted (customer name)" className="rounded border px-2 py-1" style={{ color: "var(--text)" }} />
                  <button onClick={markAcceptedManually} disabled={manualBusy} className="rounded px-3 py-1 font-semibold text-white" style={{ background: "#2b7a3d" }}>
                    {manualBusy ? "Saving..." : "Confirm accepted"}
                  </button>
                  <button onClick={() => setManualOpen(false)} className="underline">Cancel</button>
                </div>
              )}
            </div>
          )}
        </div>
      )}
      <div className={tab !== "details" ? "hidden" : ""}>
      {locked && project!.outcome !== "Superseded" && (
        <div className="mt-4 flex flex-wrap items-end gap-4 rounded-xl border border-[var(--border)] p-4">
          {customerPoField(true)}
          {outcomeFields(true)}
          {outcomeMsg && <span className={`pb-2 text-sm ${outcomeMsg === "Saved" ? "text-[var(--bb-good)]" : outcomeMsg === "Saving..." ? "text-[var(--muted)]" : "text-[var(--bb-bad)]"}`}>{outcomeMsg}</span>}
        </div>
      )}
      {locked && (
        <div className="mt-4 grid sm:grid-cols-3">{supervisorFields(true)}</div>
      )}
      <fieldset disabled={locked} className="m-0 min-w-0 border-0 p-0">
      {error && (
        <div className="mt-4 rounded-lg border border-red-300 bg-red-50 px-4 py-2 text-sm text-red-900">
          {error}
        </div>
      )}

      {isNew && prefill?.fromCalculator && (
        <div className="mt-4 rounded-lg border border-[#f3d48a] bg-[#fff8e6] px-4 py-2 text-sm text-[#5c430b]">
          Started from the pack calculator: the products and m² are filled in. Pick the customer and check the details.
        </div>
      )}

      {isNew && prefill?.siteVisit && (
        <div className="mt-4 rounded-lg border border-[#f3d48a] bg-[#fff8e6] px-4 py-2 text-sm text-[#5c430b]">
          Started from{" "}
          <Link href={`/dashboard/site-visits/${prefill.siteVisit.id}`} className="font-semibold underline">
            site visit SV{prefill.siteVisit.visit_number}
          </Link>
          . Address, contact and measured m² are filled in
          {prefill.customer_id ? "" : ` — pick or add the customer (“+ Add new customer” starts with ${prefill.customer_name || "the visit's name"})`}
          {prefill.lines.some((l) => !l.part_id) ? ", and choose the product on any line left blank" : ""}.
        </div>
      )}

      {!isNew && project!.accepted_at && (
        <div className="mt-4 flex items-center gap-2 rounded-lg border border-green-300 bg-green-50 px-4 py-2 text-sm text-green-900">
          <span>✓</span>
          <span>
            Accepted {/(entered by staff)/.test(project!.accepted_name || "") ? "by" : "online by"} <strong>{project!.accepted_name}</strong> on{" "}
            {new Date(project!.accepted_at).toLocaleString("en-AU")}
          </span>
        </div>
      )}

      {/* Header fields */}
      <div className="mt-6 grid grid-cols-1 gap-4 rounded-xl border border-[var(--border)] p-5 sm:grid-cols-3">
        <label className="flex flex-col gap-1 text-sm sm:col-span-2">
          Customer
          <SearchSelect
            className="w-full rounded-lg border border-[var(--border)] px-3 py-2"
            emptyLabel="Select customer..."
            placeholder="Type the customer name..."
            value={form.customer_id}
            pinned={{ id: "__new__", label: "+ Add new customer..." }}
            options={customerList.map((c) => ({ id: c.id, label: c.name }))}
            onChange={(id) => setCustomer(id)}
          />
        </label>
        {!locked && customerPoField(false)}
        <label className="flex flex-col gap-1 text-sm">
          Category
          <select
            className="rounded-lg border border-[var(--border)] px-3 py-2"
            value={form.category}
            onChange={(e) => setForm({ ...form, category: e.target.value })}
          >
            <option value="">—</option>
            {CATEGORIES.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </label>

        <label className="flex flex-col gap-1 text-sm">
          Job type
          <select
            className="rounded-lg border border-[var(--border)] px-3 py-2"
            value={form.job_type}
            onChange={(e) => setForm({ ...form, job_type: e.target.value })}
          >
            {(JOB_TYPES.includes(form.job_type) || !form.job_type ? JOB_TYPES : [...JOB_TYPES, form.job_type]).map((j) => (
              <option key={j}>{j}</option>
            ))}
          </select>
        </label>
        {isSupplyOnly && (
          <label className="flex flex-col gap-1 text-sm">
            Price point
            <select
              className="rounded-lg border border-[var(--border)] px-3 py-2"
              value={form.price_tier}
              onChange={(e) => setForm({ ...form, price_tier: e.target.value })}
            >
              {project && !project.price_tier && <option value="">Standard (old supply/pack price)</option>}
              {PRICE_TIERS.map((t) => (
                <option key={t.value} value={t.value}>
                  {t.label}
                </option>
              ))}
            </select>
          </label>
        )}
        {!locked && outcomeFields(false)}
        <label className="flex flex-col gap-1 text-sm">
          Entry date
          <input
            type="date"
            className="rounded-lg border border-[var(--border)] px-3 py-2"
            value={form.entry_date}
            onChange={(e) => setForm({ ...form, entry_date: e.target.value })}
          />
        </label>

        <label className="flex flex-col gap-1 text-sm">
          Lot no.
          <span className="text-xs font-normal text-[var(--muted)]">Use this field only for the lot number</span>
          <input
            className="rounded-lg border border-[var(--border)] px-3 py-2"
            placeholder="e.g. 12"
            value={form.lot_no}
            onChange={(e) => setForm({ ...form, lot_no: e.target.value })}
          />
        </label>
        <label className="flex flex-col gap-1 text-sm sm:col-span-2">
          Address
          <span className="text-xs font-normal text-[var(--muted)]">Full street address: house number and street name (suburb goes in the Suburb box)</span>
          <input
            className="rounded-lg border border-[var(--border)] px-3 py-2"
            placeholder="e.g. 375 Swansea Road"
            value={form.address}
            onChange={(e) => setForm({ ...form, address: e.target.value })}
          />
          <MapsLink address={form.address} suburb={form.suburb} className="self-start" />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          Suburb
          <input
            className="rounded-lg border border-[var(--border)] px-3 py-2"
            value={form.suburb}
            onChange={(e) => setForm({ ...form, suburb: e.target.value })}
          />
        </label>
        <label className="flex flex-col gap-1 text-sm sm:col-span-2">
          <span>
            Internal notes{" "}
            <span className="font-normal text-[var(--muted)]">(internal only — not shown to the customer or the contractor)</span>
          </span>
          <textarea
            className="rounded-lg border border-[var(--border)] px-3 py-2"
            rows={2}
            placeholder="e.g. Builder asked for price by Friday, energy report rev C"
            value={form.internal_notes}
            onChange={(e) => setForm({ ...form, internal_notes: e.target.value })}
          />
        </label>

        <p className="text-xs font-medium uppercase text-[var(--muted)] sm:col-span-3">
          Quote contact — the estimator or director who sees and approves the quote (not the customer's standing contact)
        </p>
        {savedContacts.length > 0 && (
          <label className="flex flex-col gap-1 text-sm sm:col-span-3">
            Pick a saved contact
            <select
              className="rounded-lg border border-[var(--border)] px-3 py-2"
              value=""
              onChange={(e) => {
                const c = savedContacts[Number(e.target.value)];
                if (c) setForm((f) => ({ ...f, contact_name: c.name, contact_phone: c.phone, contact_email: c.email }));
              }}
            >
              <option value="">Choose from this customer&apos;s previous contacts…</option>
              {savedContacts.map((c, i) => (
                <option key={i} value={i}>
                  {[c.name || "(no name)", c.phone, c.email].filter(Boolean).join(" · ")}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="flex flex-col gap-1 text-sm">
          Contact name
          <input
            className="rounded-lg border border-[var(--border)] px-3 py-2"
            value={form.contact_name}
            onChange={(e) => setForm({ ...form, contact_name: e.target.value })}
          />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="flex items-center justify-between gap-2">Contact phone <CallLink phone={form.contact_phone} /></span>
          <input
            className="rounded-lg border border-[var(--border)] px-3 py-2"
            value={form.contact_phone}
            onChange={(e) => setForm({ ...form, contact_phone: e.target.value })}
          />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          Contact email
          <input
            className="rounded-lg border border-[var(--border)] px-3 py-2"
            value={form.contact_email}
            onChange={(e) => setForm({ ...form, contact_email: e.target.value })}
          />
        </label>

        {!locked && supervisorFields(false)}

        <div className="flex items-center gap-2 text-sm sm:col-span-3">
          <input
            type="checkbox"
            checked={form.show_qty_on_quote}
            onChange={(e) => setForm({ ...form, show_qty_on_quote: e.target.checked })}
          />
          <span>Show m² quantities to the customer on the printed quote</span>
          <span className="text-xs font-normal text-[var(--muted)]">
            (off by default — hides exact measurements so the quote can&apos;t be easily shopped around)
          </span>
        </div>
        <div className="flex items-center gap-2 text-sm sm:col-span-3">
          <input
            type="checkbox"
            checked={form.show_prices_on_quote}
            onChange={(e) => setForm({ ...form, show_prices_on_quote: e.target.checked })}
          />
          <span>Show the price of each line to the customer on the quote link</span>
          <span className="text-xs font-normal text-[var(--muted)]">(off by default — customer sees the totals only)</span>
        </div>

        <label className="flex flex-col gap-1 text-sm sm:col-span-3">
          <span>
            Notes <span className="text-xs text-[var(--muted)]">(included on the quote for the customer to see)</span>
          </span>
          <textarea
            className="rounded-lg border border-[var(--border)] px-3 py-2"
            rows={2}
            value={form.notes}
            onChange={(e) => setForm({ ...form, notes: e.target.value })}
          />
        </label>

        <label className="flex flex-col gap-1 text-sm sm:col-span-3">
          <span>
            Notes for the contractor{" "}
            <span className="font-normal text-[var(--muted)]">(not shown on the quote — copied onto the work order when you create it)</span>
          </span>
          <textarea
            className="rounded-lg border border-[var(--border)] px-3 py-2"
            rows={2}
            placeholder="e.g. Gate code 1234, dog in yard, call Mitch 10 min before arriving"
            value={form.contractor_notes}
            onChange={(e) => setForm({ ...form, contractor_notes: e.target.value })}
          />
        </label>

        <QuoteFiles projectId={project?.id ?? null} locked={locked} />
      </div>

      {/* Line items */}
      <div className="mt-6">
        <div className="flex items-center justify-between">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="mr-1 text-lg font-bold">Line items</h2>
            {supplierButtons.length > 0 && (
              <>
                <span className="text-xs text-[var(--muted)]">Products from:</span>
                {[{ id: "", name: "All" }, ...supplierButtons].map((b) => (
                  <button
                    key={b.id || "all"}
                    type="button"
                    onClick={() => chooseSupplier(b.id)}
                    className={`rounded-full border px-3 py-1 text-xs font-medium ${
                      supplierPick === b.id ? "border-[#201f1c] bg-[#201f1c] text-white" : "border-[var(--border)] bg-white text-[var(--muted)] hover:text-[var(--text)]"
                    }`}
                  >
                    {b.name}
                  </button>
                ))}
              </>
            )}
          </div>
          <button onClick={() => addLine(null)} className="text-sm text-accent hover:underline">
            + Add line
          </button>
        </div>
        {contractOn && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-orange-200 bg-orange-50 px-4 py-2.5 text-sm text-orange-900 dark:border-orange-900 dark:bg-orange-950/40 dark:text-orange-200">
            <span>
              <strong>{selectedCustomer?.name} contract pricing</strong> — rates from{" "}
              {contractSetDate ? shortDate(contractSetDate) : "—"}. Contract lines charge the builder&apos;s $/m² on the m² entered; packs and stock come from the linked Inventory item.
            </span>
            <Link href={`/dashboard/customers/${form.customer_id}/contract-pricing`} className="font-medium underline">
              Contract pricing →
            </Link>
          </div>
        )}
        {isSupplyOnly && contractLines.length > 0 && (
          <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
            This builder has contract supply &amp; install rates — they don&apos;t apply to a Supply only quote.
          </div>
        )}
        {lineTable(null)}
      </div>

      {/* Optional extras */}
      <div className="mt-6 rounded-xl border border-[var(--border)] p-5">
        <div className="flex items-center gap-2 text-sm font-medium">
          <input type="checkbox" checked={optionKeys.length > 0} onChange={(e) => toggleOptions(e.target.checked)} />
          <span>Customer wants optional extras</span>
          <span className="font-normal text-[var(--muted)]">
            (shown on the quote as separate options priced on their own, not added to the main total)
          </span>
        </div>

        {optionKeys.map((k) => {
          const ot = optionTotals[k];
          return (
            <div key={k} className="mt-5 border-t border-[var(--border)] pt-4">
              <div className="flex flex-wrap items-center gap-3">
                <span className="rounded-md bg-accent px-2 py-1 text-sm font-bold text-white">Option {k}</span>
                <input
                  className="min-w-[14rem] flex-1 rounded-lg border border-[var(--border)] px-3 py-1.5 text-sm"
                  placeholder="Option name, e.g. Garage ceiling R4.0"
                  value={optTitles[k] || ""}
                  onChange={(e) => setOptTitles((prev) => ({ ...prev, [k]: e.target.value }))}
                />
                <div className="flex items-center gap-1.5 text-sm">
                  <input
                    type="checkbox"
                    checked={optAccepted.includes(k)}
                    onChange={(e) =>
                      setOptAccepted((prev) => (e.target.checked ? [...prev, k] : prev.filter((x) => x !== k)))
                    }
                  />
                  <span>Accepted</span>
                </div>
                <button onClick={() => addLine(k)} className="text-sm text-accent hover:underline">
                  + Add line
                </button>
                <button onClick={() => removeOption(k)} className="text-sm text-[var(--muted)] hover:underline">
                  Remove option
                </button>
              </div>
              {lineTable(k)}
              <div className="mt-3 flex flex-wrap items-center gap-3 text-sm">
                <span className="font-medium">Option {k} discount / markup</span>
                <div className="flex overflow-hidden rounded-lg border border-[var(--border)] text-xs">
                  {(["amount", "percent"] as const).map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => {
                        setOptAdjMode((prev) => ({ ...prev, [k]: m }));
                        setOptAdjText((prev) => ({ ...prev, [k]: "" }));
                      }}
                      className={`px-3 py-1.5 ${(optAdjMode[k] ?? "amount") === m ? "bg-accent text-white" : "text-[var(--muted)]"}`}
                    >
                      {m === "amount" ? "$ Amount" : "% Percent"}
                    </button>
                  ))}
                </div>
                <input
                  type="text"
                  inputMode="decimal"
                  className="w-28 rounded-lg border border-[var(--border)] px-3 py-1.5"
                  placeholder={(optAdjMode[k] ?? "amount") === "percent" ? "e.g. -10" : "e.g. -50"}
                  value={optAdjText[k] ?? ""}
                  onFocus={(e) => e.target.select()}
                  onChange={(e) => {
                    const v = e.target.value;
                    if (/^-?\d*\.?\d*$/.test(v)) setOptAdjText((prev) => ({ ...prev, [k]: v }));
                  }}
                />
                <span className="text-xs text-[var(--muted)]">
                  {(optAdjMode[k] ?? "amount") === "percent" ? "% of option total, negative = discount" : "$, negative = discount"}
                  {ot.adj ? ` · = ${ot.adj > 0 ? "+" : ""}${fmtCurrency(ot.adj)} ${ot.adj > 0 ? "markup" : "discount"}` : ""}
                </span>
              </div>
              <div className="mt-2 text-right text-sm text-[var(--muted)]">
                {optionTitle(optTitles, k)}: {fmtCurrency(ot.sub)} ex GST · GST {fmtCurrency(ot.gst)} ·{" "}
                <span className="font-semibold text-[var(--text)]">{fmtCurrency(ot.total)} inc GST</span>
              </div>
            </div>
          );
        })}

        {optionKeys.length > 0 && optionKeys.length < OPTION_KEYS.length && (
          <button onClick={addOption} className="mt-4 text-sm text-accent hover:underline">
            + Add another option (Option {OPTION_KEYS.find((k) => !optionKeys.includes(k))})
          </button>
        )}
      </div>

      {/* Travel allowance (internal) */}
      <div className="mt-6 rounded-xl border border-[var(--border)] p-5">
        <label className="flex flex-wrap items-center gap-2 text-sm font-medium">
          <input
            type="checkbox"
            checked={travelOn}
            onChange={(e) => {
              setTravelOn(e.target.checked);
              if (e.target.checked && travel.length === 0) setTravel([{ note: "", amount: "" }]);
            }}
          />
          <span>Travel allowance for the contractor</span>
          <span className="font-normal text-[var(--muted)]">(not shown as a line on the quote: the customer pays it through the quote total, and it is added to the contractor&apos;s labour cost)</span>
        </label>
        {travelOn && (
          <div className="mt-3 flex flex-col gap-2">
            {travel.map((t, i) => (
              <div key={i} className="flex flex-wrap items-center gap-2">
                <input
                  className="min-w-[14rem] flex-1 rounded-lg border border-[var(--border)] px-3 py-1.5 text-sm"
                  placeholder="e.g. Travel to Yea (approx. 90 km)"
                  value={t.note}
                  onChange={(e) => setTravel((prev) => prev.map((x, k) => (k === i ? { ...x, note: e.target.value } : x)))}
                />
                <div className="flex items-center gap-1 text-sm">
                  $
                  <input
                    type="text"
                    inputMode="decimal"
                    className="w-28 rounded-lg border border-[var(--border)] px-3 py-1.5 text-right"
                    placeholder="0.00"
                    value={t.amount}
                    onFocus={(e) => e.target.select()}
                    onChange={(e) => {
                      const v = e.target.value;
                      if (/^\d*\.?\d{0,2}$/.test(v)) setTravel((prev) => prev.map((x, k) => (k === i ? { ...x, amount: v } : x)));
                    }}
                  />
                </div>
                <button
                  type="button"
                  onClick={() => setTravel((prev) => prev.filter((_, k) => k !== i))}
                  className="text-sm text-[var(--muted)] hover:underline"
                >
                  Remove
                </button>
              </div>
            ))}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <button type="button" onClick={() => setTravel((prev) => [...prev, { note: "", amount: "" }])} className="text-sm text-accent hover:underline">
                + Add travel amount
              </button>
              <span className="text-sm text-[var(--muted)]">
                Travel total: <span className="font-semibold text-[var(--text)]">{fmtCurrency(travelTotal)}</span>
              </span>
            </div>
          </div>
        )}
      </div>

      {/* Non-compliance fee (work order only) */}
      <div className="mt-3 rounded-xl border border-[var(--border)] p-5">
        <label className="flex flex-wrap items-center gap-2 text-sm font-medium">
          <input type="checkbox" checked={ncOn} onChange={(e) => setNcOn(e.target.checked)} />
          <span>Non-compliance fee</span>
          <span className="font-normal text-[var(--muted)]">(not shown as a line on the quote: it is included in the quote total, and added to the contractor&apos;s labour cost and the work order)</span>
        </label>
        {ncOn && (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <input
              className="min-w-[14rem] flex-1 rounded-lg border border-[var(--border)] px-3 py-1.5 text-sm"
              placeholder="e.g. Non-compliance fee — reason"
              value={ncNote}
              onChange={(e) => setNcNote(e.target.value)}
            />
            <div className="flex items-center gap-1 text-sm">
              $
              <input
                type="text"
                inputMode="decimal"
                className="w-28 rounded-lg border border-[var(--border)] px-3 py-1.5 text-right"
                placeholder="0.00"
                value={ncAmount}
                onFocus={(e) => e.target.select()}
                onChange={(e) => {
                  const v = e.target.value;
                  if (/^\d*\.?\d{0,2}$/.test(v)) setNcAmount(v);
                }}
              />
            </div>
          </div>
        )}
      </div>

      {/* Discount / markup */}
      <div className="mt-6 rounded-xl border border-[var(--border)] p-5">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-bold">Discount / markup</h2>
          <div className="flex items-center rounded-lg border border-[var(--border)] p-0.5 text-sm">
            <button
              type="button"
              onClick={() => setAdjustMode("amount")}
              className={`rounded-md px-3 py-1 font-medium ${
                adjustMode === "amount" ? "bg-accent text-white" : "text-[var(--muted)]"
              }`}
            >
              $ Amount
            </button>
            <button
              type="button"
              onClick={() => setAdjustMode("percent")}
              className={`rounded-md px-3 py-1 font-medium ${
                adjustMode === "percent" ? "bg-accent text-white" : "text-[var(--muted)]"
              }`}
            >
              % Percent
            </button>
          </div>
        </div>
        <p className="mt-1 text-xs text-[var(--muted)]">
          A positive number adds a markup on top of the line items below; a negative number applies a
          discount.
        </p>

        <div className="mt-3 flex items-end gap-4">
          {adjustMode === "amount" ? (
            <label className="flex flex-col gap-1 text-sm">
              Adjustment ($, can be negative)
              <input
                type="text"
                inputMode="decimal"
                placeholder="0"
                onFocus={(e) => e.target.select()}
                className="w-48 rounded-lg border border-[var(--border)] px-3 py-2"
                value={markupText}
                onChange={(e) => {
                  const v = e.target.value;
                  // allows a leading minus and a half-typed number like "-" or "-100."
                  if (!/^-?\d*\.?\d{0,2}$/.test(v)) return;
                  setMarkupText(v);
                  setForm({ ...form, quote_markup: Number(v) || 0 });
                }}
              />
            </label>
          ) : (
            <label className="flex flex-col gap-1 text-sm">
              Adjustment (%, can be negative)
              <input
                type="text"
                inputMode="decimal"
                placeholder="0"
                onFocus={(e) => e.target.select()}
                className="w-48 rounded-lg border border-[var(--border)] px-3 py-2"
                value={percentText}
                onChange={(e) => {
                  const v = e.target.value;
                  if (!/^-?\d*\.?\d{0,2}$/.test(v)) return;
                  setPercentText(v);
                  setAdjustPercent(Number(v) || 0);
                }}
              />
            </label>
          )}
          <div className="pb-2 text-sm text-[var(--muted)]">
            = <span className="font-medium text-[var(--text)]">{fmtCurrency(adjustmentAmount)}</span>{" "}
            {adjustmentAmount >= 0 ? "markup" : "discount"}
          </div>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-[var(--border)] pt-3 text-sm">
          <span className="font-medium">Round the total (inc GST):</span>
          {[
            { label: "Nearest $1", step: 1, mode: "near" },
            { label: "Round down", step: 1, mode: "down" },
            { label: "Round up", step: 1, mode: "up" },
            { label: "Nearest $5", step: 5, mode: "near" },
            { label: "Nearest $10", step: 10, mode: "near" },
          ].map((b) => (
            <button
              key={b.label}
              type="button"
              onClick={() => {
                // Keeps your discount/markup and only nudges it by the few cents needed to land on the rounded total.
                const t = Math.round(grandTotal * 100) / 100;
                const r =
                  b.mode === "down" ? Math.floor(t / b.step + 1e-9) * b.step : b.mode === "up" ? Math.ceil(t / b.step - 1e-9) * b.step : Math.round(t / b.step) * b.step;
                setTotalTo(r);
              }}
              className="rounded-lg border border-[var(--border)] px-3 py-1 hover:border-accent"
            >
              {b.label}
            </button>
          ))}
          <span className="text-[var(--muted)]">or set it to $</span>
          <input
            type="text"
            inputMode="decimal"
            placeholder="e.g. 950"
            className="w-28 rounded-lg border border-[var(--border)] px-3 py-1 text-right"
            value={targetText}
            onFocus={(e) => e.target.select()}
            onChange={(e) => {
              if (/^\d*\.?\d{0,2}$/.test(e.target.value)) setTargetText(e.target.value);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                setTotalTo(Number(targetText));
              }
            }}
          />
          <button type="button" onClick={() => setTotalTo(Number(targetText))} className="rounded-lg bg-accent px-3 py-1 font-medium text-white">
            Set
          </button>
          <span className="w-full text-xs text-[var(--muted)]">
            {acceptedOptKeys.length > 0 ? "Total payable now" : "Total now"} {fmtCurrency(grandTotal)}{acceptedOptKeys.length > 0 ? " (main quote + accepted options)" : ""}. The few cents are added to or taken off your discount/markup above, so the total including GST comes out on a round figure.
          </span>
        </div>
      </div>

      {/* Totals */}
      <div className="mt-6 grid gap-6 rounded-xl border border-[var(--border)] p-5 lg:grid-cols-[minmax(0,1fr)_minmax(280px,380px)]">
        <div className="grid grid-cols-2 content-start gap-6 sm:grid-cols-3 lg:grid-cols-3 xl:grid-cols-5">
          <div>
            <div className="text-xs uppercase text-[var(--muted)]">Line items</div>
            <div className="text-lg font-semibold">{fmtCurrency(chargeBeforeMarkup)}</div>
          </div>
          <div>
            <div className="text-xs uppercase text-[var(--muted)]">
              Customer discount{customerDiscountPct > 0 ? ` (${customerDiscountPct}%)` : ""}
            </div>
            <div className={`text-lg font-semibold ${customerDiscountTotal > 0 ? "text-red-700" : ""}`}>
              {customerDiscountTotal > 0 ? `-${fmtCurrency(customerDiscountTotal)}` : fmtCurrency(0)}
            </div>
          </div>
          <div>
            <div className="text-xs uppercase text-[var(--muted)]">Discount / markup</div>
            <div className={`text-lg font-semibold ${adjustmentAmount + travelTotal + ncTotal < 0 ? "text-red-700" : ""}`}>
              {adjustmentAmount + travelTotal + ncTotal >= 0 ? "+" : ""}
              {fmtCurrency(adjustmentAmount + travelTotal + ncTotal)}
            </div>
            {travelTotal + ncTotal > 0 && <div className="text-xs text-[var(--muted)]">incl. {fmtCurrency(travelTotal + ncTotal)} travel/fees</div>}
          </div>
          <div>
            <div className="text-xs uppercase text-[var(--muted)]">Subtotal (ex GST)</div>
            <div className="text-lg font-semibold">{fmtCurrency(subtotal)}</div>
          </div>
          <div>
            <div className="text-xs uppercase text-[var(--muted)]">GST — 10% on top</div>
            <div className="text-lg font-semibold">{fmtCurrency(gst)}</div>
          </div>
        </div>

        {optionKeys.length === 0 ? (
          <div className="bb-total-box flex flex-col justify-center gap-1 rounded-xl px-6 py-5">
            <div className="bb-total-label text-xs font-semibold uppercase tracking-wider">Total payable (inc GST)</div>
            <div className="text-4xl font-bold tabular-nums">{fmtCurrency(total)}</div>
            <div className="bb-total-sub text-sm">
              {installedM2.toLocaleString("en-AU", { maximumFractionDigits: 1 })} m² installed
              {form.customer_po.trim() ? ` · PO ${form.customer_po.trim()}` : ""}
            </div>
          </div>
        ) : (
          <div className="bb-total-box flex w-full flex-col rounded-xl px-6 py-5 lg:ml-auto">
            <div className="bb-total-label text-xs font-semibold uppercase tracking-wider">Total payable (inc GST)</div>
            <div className="bb-total-row mt-1 flex justify-between gap-3 border-b border-dashed py-1.5 text-sm tabular-nums">
              <span>Main quote</span>
              <span>{fmtCurrency(total)}</span>
            </div>
            {optionKeys.map((k) => {
              const on = optAccepted.includes(k);
              return (
                <div key={k} className={`bb-total-row flex justify-between gap-3 border-b border-dashed py-1.5 text-sm tabular-nums ${on ? "" : "bb-total-sub"}`}>
                  <span>
                    {optionTitle(optTitles, k)}{" "}
                    <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${on ? "bg-green-400 text-black" : "bg-orange-400 text-black"}`}>
                      {on ? "Accepted" : "Not accepted"}
                    </span>
                  </span>
                  <span className={on ? "" : "line-through"}>{on ? "+ " : ""}{fmtCurrency(optionTotals[k].total)}</span>
                </div>
              );
            })}
            <div className="mt-2 flex items-baseline justify-between gap-3 tabular-nums">
              <span className="text-sm font-semibold">Total payable</span>
              <span className="text-4xl font-bold">{fmtCurrency(grandTotal)}</span>
            </div>
            {acceptedOptKeys.length === 0 && <div className="bb-total-sub mt-1 text-xs">No option accepted yet, so this is the main quote only.</div>}
            {form.customer_po.trim() && <div className="bb-total-sub mt-1 text-sm">PO {form.customer_po.trim()}</div>}
          </div>
        )}

        <div className="border-t border-[var(--border)] pt-4 lg:col-span-2">
          <p className="mb-2 text-xs font-medium uppercase text-[var(--muted)]">
            Internal only — not shown to the customer
          </p>
          <div className="grid grid-cols-2 gap-6 sm:grid-cols-5">
            <div>
              <div className="text-xs uppercase text-[var(--muted)]">Total installed m²</div>
              <div className="font-medium">{installedM2.toLocaleString("en-AU", { maximumFractionDigits: 1 })} m²</div>
              {optionsM2 > 0 && <div className="text-xs text-[var(--muted)]">+ {optionsM2.toLocaleString("en-AU", { maximumFractionDigits: 1 })} m² in unaccepted options</div>}
            </div>
            <div>
              <div className="text-xs uppercase text-[var(--muted)]">Material cost</div>
              <div className="font-medium">{fmtCurrency(materialCost)}</div>
            </div>
            <div>
              <div className="text-xs uppercase text-[var(--muted)]">Labour cost</div>
              <div className="font-medium">{fmtCurrency(labourCost)}</div>
              {travelTotal + ncTotal > 0 && <div className="text-xs text-[var(--muted)]">incl. {fmtCurrency(travelTotal + ncTotal)} travel/fees</div>}
            </div>
            <div>
              <div className="text-xs uppercase text-[var(--muted)]">Profit</div>
              <div className="font-medium">{fmtCurrency(profit)}</div>
            </div>
            <div>
              <div className="text-xs uppercase text-[var(--muted)]">Margin</div>
              <div className="font-medium">{marginPct.toFixed(1)}%</div>
            </div>
          </div>
        </div>
      </div>
      </fieldset>
      </div>

      {newCustomerOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-sm rounded-xl bg-[var(--surface)] p-5 shadow-xl">
            <h3 className="text-lg font-bold">Add new customer</h3>
            <div className="mt-4 flex flex-col gap-3">
              <label className="flex flex-col gap-1 text-sm">
                Name
                <input
                  autoFocus
                  className="rounded-lg border border-[var(--border)] px-3 py-2"
                  value={newCustomerForm.name}
                  onChange={(e) => setNewCustomerForm({ ...newCustomerForm, name: e.target.value })}
                />
              </label>
              <label className="flex flex-col gap-1 text-sm">
                Category
                <select
                  className="rounded-lg border border-[var(--border)] px-3 py-2"
                  value={newCustomerForm.category}
                  onChange={(e) =>
                    setNewCustomerForm({ ...newCustomerForm, category: e.target.value as Customer["category"] })
                  }
                >
                  {CATEGORIES.map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1 text-sm">
                Discount %
                <input
                  type="number"
                  step="0.1"
                  className="rounded-lg border border-[var(--border)] px-3 py-2"
                  value={newCustomerForm.discount_pct}
                  onChange={(e) =>
                    setNewCustomerForm({ ...newCustomerForm, discount_pct: Number(e.target.value) })
                  }
                />
              </label>
              <p className="text-xs text-[var(--muted)]">
                You can fill in contact details, payment terms, etc. later from the Customers page.
              </p>
            </div>
            <div className="mt-5 flex justify-end gap-3">
              <button
                onClick={() => setNewCustomerOpen(false)}
                className="rounded-lg border border-[var(--border)] px-4 py-2 text-sm font-medium"
              >
                Cancel
              </button>
              <button
                onClick={saveNewCustomer}
                disabled={savingCustomer}
                className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white disabled:opacity-60"
              >
                {savingCustomer ? "Saving..." : "Add customer"}
              </button>
            </div>
          </div>
        </div>
      )}

      {emailOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-xl rounded-xl bg-[var(--surface)] p-5 shadow-xl">
            <h3 className="text-lg font-bold">Email quote to customer</h3>
            {emailSent ? (
              <>
                <p className="mt-3 break-words text-sm text-green-700">Sent to {emailAddress}.</p>
                <div className="mt-5 flex justify-end">
                  <button
                    onClick={() => setEmailOpen(false)}
                    className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white"
                  >
                    Done
                  </button>
                </div>
              </>
            ) : (
              <>
                <label className="mt-4 flex flex-col gap-1 text-sm">
                  Email address (add more than one by separating them with a comma or a space)
                  <textarea
                    autoFocus
                    rows={3}
                    inputMode="email"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    className="rounded-lg border border-[var(--border)] px-3 py-2"
                    value={emailAddress}
                    onChange={(e) => setEmailAddress(e.target.value)}
                  />
                </label>
                <label className="mt-3 flex flex-col gap-1 text-sm">
                  <span>
                    Message to the customer <span className="text-[var(--muted)]">(optional — shown at the top of the email)</span>
                  </span>
                  <textarea
                    rows={4}
                    maxLength={2000}
                    placeholder="e.g. Hi Mark, as discussed on site, here is the quote for the ceiling and walls."
                    className="rounded-lg border border-[var(--border)] px-3 py-2"
                    value={emailMessage}
                    onChange={(e) => setEmailMessage(e.target.value)}
                  />
                </label>
                <label className="mt-3 flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={emailAttachPl} onChange={(e) => setEmailAttachPl(e.target.checked)} />
                  Attach our public liability certificate
                  <span className="text-[var(--muted)]">(from Company Documents)</span>
                </label>
                {emailError && <p className="mt-2 text-sm text-red-700">{emailError}</p>}
                <div className="mt-5 flex justify-end gap-3">
                  <button
                    onClick={() => setEmailOpen(false)}
                    className="rounded-lg border border-[var(--border)] px-4 py-2 text-sm font-medium"
                  >
                    Cancel
                  </button>
                  <button
                    onClick={sendQuoteEmail}
                    disabled={emailSending}
                    className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white disabled:opacity-60"
                  >
                    {emailSending ? "Sending..." : "Send"}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
