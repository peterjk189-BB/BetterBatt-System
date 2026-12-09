"use client";
import { quoteLabel } from "@/lib/quoteLabel";

import { useMemo, useState, useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { createClient } from "@/lib/supabase/client";
import { logAudit } from "@/lib/audit";
import type { ProgressInspection, ProgressSwms } from "@/lib/jobProgress";
import JobProgressStrip from "./JobProgressStrip";

type Project = {
  id: string;
  quote_number: number;
  address: string | null;
  suburb: string | null;
  job_type: string;
  quote_markup: number;
  customers: { name: string } | null;
};

type Sub = { id: string; name: string; phone: string | null; email: string | null };
type LabourItem = { id: string; code: string; description: string; contractor_rate: number };
type Part = { id: string; name: string; installer_rate_per_m2?: number; coverage_m2?: number | null; is_stock_item?: boolean | null };
import { lineRate } from "@/lib/woRate";
import { woLinePacks } from "@/lib/picking";
import PartPicker from "../PartPicker";
import { todayAU } from "@/lib/dates";
import { componentQty, type Bom } from "@/lib/bom";
import { plural } from "@/lib/units";
import MapsLink from "../MapsLink";
import CallLink from "../CallLink";
import { hasSupervisor, supervisorFrom, supervisorPatch } from "@/lib/siteSupervisor";

type WorkOrder = {
  id: string;
  wo_number: string;
  project_id: string | null;
  contractor_id: string | null;
  po_number: string | null;
  po_value: number | null;
  entry_date: string | null;
  completed_date: string | null;
  jsa_received: boolean;
  notes: string | null;
  archived: boolean;
  on_hold?: boolean;
  hold_reason?: string | null;
  authorised_at?: string | null;
  /** Copied from the quote (migration 0124); can be changed here for this job. */
  site_supervisor_name?: string | null;
  site_supervisor_phone?: string | null;
  site_supervisor_email?: string | null;
};

type Line = {
  id?: string;
  /** Stable client-side key so a line keeps its identity before and after it is first saved. */
  uid?: string;
  part_id: string | null;
  task_date?: string | null;
  task_time?: string | null;
  completed?: boolean;
  labour_item_id?: string | null;
  /** Contractor pay per unit of qty. Defaults from the product's installer rate. */
  rate?: number | null;
  qty: number;
  subcontractor_id?: string | null;
  paid?: boolean;
  note?: string | null;
  sort_order?: number;
  /** Bill-of-materials line (migration 0110): the task line it belongs to. */
  component_of?: string | null;
  component_manual?: boolean | null;
};

/** A bill-of-materials item under a task line (e.g. high tack tape under "Taping of doors and windows"). */
type Mat = { id?: string; uid: string; parent_uid: string; part_id: string; qty: number; manual: boolean };

let uidCounter = 0;
function newUid() {
  uidCounter += 1;
  return `new-${Date.now()}-${uidCounter}`;
}

function fmtCurrency(n: number) {
  return n.toLocaleString("en-AU", { style: "currency", currency: "AUD" });
}

export default function WorkOrderEditor({
  workOrder,
  internalNotes = "",
  lines,
  prefillHeader,
  projects,
  subs,
  labourItems,
  parts,
  isAdmin,
  canInspect = true,
  progress,
  skippedOptionLines = 0,
  bom = {},
  packUnits = {},
}: {
  workOrder: WorkOrder | null;
  /** Office-only notes (work_order_internal_notes, migration 0106). Never shown to the contractor. */
  internalNotes?: string;
  lines: Line[];
  prefillHeader: {
    project_id: string;
    wo_number: string;
    po_value: number;
    notes?: string;
    site_supervisor_name?: string;
    site_supervisor_phone?: string;
    site_supervisor_email?: string;
  } | null;
  projects: Project[];
  subs: Sub[];
  labourItems: LabourItem[];
  parts: Part[];
  isAdmin: boolean;
  /** Admin/office only: contractors don't carry out inspections. */
  canInspect?: boolean;
  /** This work order's SWMS and inspections, for the job progress strip (saved work orders only). */
  progress?: { swms: ProgressSwms[]; inspections: ProgressInspection[]; siteVisits?: { id: string; visit_number: number; visit_date: string; status: string }[] };
  /** New work orders: quote lines left out because their Option hasn't been accepted. */
  skippedOptionLines?: number;
  /** Products' components (bill of materials, migration 0110). */
  bom?: Bom;
  /** Single-unit name per product (roll, box...), for showing component quantities. */
  packUnits?: Record<string, string>;
}) {
  const supabase = createClient();
  const router = useRouter();
  const isNew = !workOrder;

  const labourItemById = useMemo(() => Object.fromEntries(labourItems.map((l) => [l.id, l])), [labourItems]);
  const partById = useMemo(() => Object.fromEntries(parts.map((p) => [p.id, p])), [parts]);
  const subById = useMemo(() => Object.fromEntries(subs.map((s) => [s.id, s])), [subs]);

  const [form, setForm] = useState({
    project_id: workOrder?.project_id || prefillHeader?.project_id || "",
    contractor_id: workOrder?.contractor_id || "",
    wo_number: workOrder?.wo_number || prefillHeader?.wo_number || "",
    po_number: workOrder?.po_number || "",
    po_value: workOrder?.po_value ?? prefillHeader?.po_value ?? 0,
    entry_date: workOrder?.entry_date || todayAU(),
    completed_date: workOrder?.completed_date || "",
    jsa_received: workOrder?.jsa_received || false,
    notes: workOrder?.notes || prefillHeader?.notes || "",
    internal_notes: internalNotes || "",
    ...supervisorFrom(workOrder ?? prefillHeader),
  });

  // Duplicate guard: a new work order for a quote that already has one (archived ones count) shows a red confirm popup.
  const [dupes, setDupes] = useState<any[]>([]);
  const [dupOpen, setDupOpen] = useState(false);
  const [dupAck, setDupAck] = useState(false);
  useEffect(() => {
    if (!isNew || !form.project_id) return;
    let alive = true;
    (async () => {
      // A revised quote (Q1105-A) is a separate record from the original (Q1105), so look across every version of the quote.
      const proj = projects.find((x) => x.id === form.project_id) as any;
      let ids: string[] = [form.project_id];
      if (proj?.quote_number) {
        const { data: sibs } = await supabase.from("projects").select("id").eq("quote_number", proj.quote_number);
        if (sibs && sibs.length > 0) ids = Array.from(new Set([form.project_id, ...(sibs as any[]).map((x) => x.id)]));
      }
      const { data } = await supabase
        .from("work_orders")
        .select("id, wo_number, archived, entry_date, po_value, subcontractors(name)")
        .in("project_id", ids)
        .order("wo_number");
      if (!alive) return;
      setDupes(data ?? []);
      setDupAck(false);
      setDupOpen((data ?? []).length > 0);
    })();
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isNew, form.project_id]);
  function createNumbered() {
    const pj = projects.find((x) => x.id === form.project_id) as any;
    const root = `QW${pj?.quote_number}${pj?.revision_letter ? `-${pj.revision_letter}` : ""}`;
    const used = new Set(dupes.map((d) => d.wo_number));
    let n = root;
    for (let i = 2; used.has(n); i++) n = `${root}-${i}`;
    if (used.has(form.wo_number.trim()) || !form.wo_number.trim()) setForm((f) => ({ ...f, wo_number: n }));
    setDupOpen(false);
  }

  const isDeliveryItem = (name: string | undefined) => /delivery/i.test(name || "");
  const selectableParts = useMemo(() => parts.filter((p) => !isDeliveryItem(p.name)), [parts]);

  const [lineItems, setLineItems] = useState<Line[]>(
    lines.length > 0
      ? lines
          .filter((l) => !l.component_of)
          .filter((l) => !isDeliveryItem(l.part_id ? partById[l.part_id]?.name : undefined))
          .map((l) => ({
            ...l,
            uid: l.id || newUid(),
            task_date: l.task_date || (workOrder ? l.task_date : form.entry_date) || null,
            completed: l.completed ?? false,
            paid: l.paid ?? false,
            rate: lineRate(
              l.rate,
              l.labour_item_id ? labourItemById[l.labour_item_id]?.contractor_rate : null,
              l.part_id ? partById[l.part_id]?.installer_rate_per_m2 : null
            ),
          }))
      : []
  );

  // Bill of materials: components follow their task line's qty unless the office has changed them.
  const [mats, setMats] = useState<Mat[]>(() =>
    lines
      .filter((l) => l.component_of && l.part_id)
      .map((l) => ({ id: l.id, uid: l.id || newUid(), parent_uid: l.component_of as string, part_id: l.part_id as string, qty: Number(l.qty) || 0, manual: !!l.component_manual }))
  );
  useEffect(() => {
    setMats((prev) => {
      const next: Mat[] = [];
      for (const l of lineItems) {
        const entries = (l.part_id && bom[l.part_id]) || [];
        const mine = prev.filter((m) => m.parent_uid === l.uid);
        for (const e of entries) {
          const auto = componentQty(l.qty, e.qty_per_unit);
          const have = mine.find((m) => m.part_id === e.component_part_id);
          next.push(have ? (have.manual ? have : { ...have, qty: auto }) : { uid: newUid(), parent_uid: l.uid as string, part_id: e.component_part_id, qty: auto, manual: false });
        }
        // Keep anything the office set by hand even if the product's bill of materials changed since.
        for (const m of mine) if (m.manual && !entries.some((e) => e.component_part_id === m.part_id)) next.push(m);
      }
      const same = next.length === prev.length && next.every((m, i) => m === prev[i] || (m.uid === prev[i].uid && m.qty === prev[i].qty && m.manual === prev[i].manual));
      return same ? prev : next;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lineItems]);
  function setMatPacks(uid: string, packs: number) {
    setMats((ms) =>
      ms.map((m) => {
        if (m.uid !== uid) return m;
        const cov = Number(partById[m.part_id]?.coverage_m2) || 0;
        return { ...m, qty: cov > 0 ? Math.max(0, packs) * cov : Math.max(0, packs), manual: true };
      })
    );
  }
  function resetMat(uid: string) {
    setMats((ms) =>
      ms.map((m) => {
        if (m.uid !== uid) return m;
        const parent = lineItems.find((l) => l.uid === m.parent_uid);
        const e = parent?.part_id ? (bom[parent.part_id] || []).find((x) => x.component_part_id === m.part_id) : undefined;
        return { ...m, qty: componentQty(parent?.qty ?? 0, e?.qty_per_unit ?? 0), manual: false };
      })
    );
  }
  /** The work_order_lines row for a component (no contractor, date or pay; contractors never see it). */
  function matRow(m: Mat, parentId: string, idx: number, parentPartId: string | null) {
    const parentName = parentPartId ? partById[parentPartId]?.name : undefined;
    return {
      part_id: m.part_id,
      qty: Number(m.qty) || 0,
      component_of: parentId,
      component_manual: m.manual,
      task_date: null,
      subcontractor_id: null,
      labour_item_id: null,
      rate: 0,
      completed: false,
      paid: false,
      note: parentName ? `For: ${parentName}` : null,
      sort_order: 1000 + idx,
    };
  }

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Task dates follow the booking date until someone sets a different date on that line.
  // A one-day job (every line on the same date) moves as a whole even if its lines had drifted from the
  // booking date, e.g. after the job was dragged to another day on the Calendar.
  function changeBookingDate(next: string) {
    const prev = form.entry_date;
    setForm((f) => ({ ...f, entry_date: next }));
    setLineItems((ls) => {
      const dates = new Set(ls.map((l) => l.task_date).filter(Boolean));
      const oneDay = dates.size <= 1;
      return ls.map((l) => (oneDay || !l.task_date || l.task_date === prev ? { ...l, task_date: next } : l));
    });
  }
  function moveAllTaskDates() {
    if (!form.entry_date) return;
    setLineItems((ls) => ls.map((l) => ({ ...l, task_date: form.entry_date })));
  }

  function addLine() {
    setLineItems((prev) => [
      ...prev,
      {
        uid: newUid(),
        part_id: null,
        task_date: form.entry_date || "",
        completed: false,
        labour_item_id: null,
        rate: 0,
        qty: 0,
        subcontractor_id: form.contractor_id || null,
        paid: false,
        note: "",
        sort_order: prev.length,
      },
    ]);
  }

  function updateLine(idx: number, patch: Partial<Line>) {
    setLineItems((prev) => prev.map((l, i) => (i === idx ? { ...l, ...patch } : l)));
  }

  function removeLine(idx: number) {
    setLineItems((prev) => prev.filter((_, i) => i !== idx));
  }

  function setContractor(contractorId: string) {
    setForm((f) => ({ ...f, contractor_id: contractorId }));
    // Only backfill lines that don't already have their own contractor assigned —
    // this preserves per-line overrides when a product line is split across
    // more than one contractor.
    setLineItems((prev) =>
      prev.map((l) => (l.subcontractor_id ? l : { ...l, subcontractor_id: contractorId || null }))
    );
  }

  function duplicateLine(idx: number) {
    setLineItems((prev) => {
      const source = prev[idx];
      const copy: Line = { ...source, id: undefined, uid: newUid(), sort_order: prev.length };
      return [...prev, copy];
    });
  }

  // Task line order: the office can drag a line by its handle or nudge it with the arrows.
  // Saving writes each line's position to sort_order, which every other view (contractor's phone,
  // picking slip, contractor invoice) already sorts by.
  function moveLine(from: number, to: number) {
    setLineItems((prev) => {
      if (from === to || from < 0 || to < 0 || from >= prev.length || to >= prev.length) return prev;
      const next = [...prev];
      const [moved] = next.splice(from, 1);
      next.splice(to, 0, moved);
      return next;
    });
  }
  const [dragArmed, setDragArmed] = useState<number | null>(null);
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  const [dragOver, setDragOver] = useState<number | null>(null);
  function endDrag() {
    setDragArmed(null);
    setDragFrom(null);
    setDragOver(null);
  }

  const selectedContractor = form.contractor_id ? subById[form.contractor_id] : undefined;

  const distinctLineContractorIds = Array.from(
    new Set(lineItems.map((l) => l.subcontractor_id || form.contractor_id).filter((id): id is string => !!id))
  );

  const contractorCost = lineItems.reduce((s, l) => s + (Number(l.qty) || 0) * (Number(l.rate) || 0), 0);

  // ---- Auto-save (saved work orders only) -------------------------------------------------
  // Lines are updated in place by id (never deleted and re-created), so picking-slip progress is kept.
  const latest = useRef({ form, lineItems, mats });
  latest.current = { form, lineItems, mats };
  const savedIds = useRef<Set<string>>(new Set(lines.filter((l) => l.id).map((l) => l.id as string)));
  const notified = useRef<Set<string>>(
    new Set(lines.filter((l) => l.task_date).map((l) => `${l.subcontractor_id || workOrder?.contractor_id || ""}|${l.task_date}`))
  );
  const autoBusy = useRef(false);
  const autoAgain = useRef(false);
  const firstRun = useRef(true);
  const [emailBox, setEmailBox] = useState<{ mode: "authorise" | "resend"; text: string } | null>(null);
  const [authorisedAt, setAuthorisedAt] = useState<string | null>(workOrder?.authorised_at ?? null);
  // Before migration 0046 the column does not exist: treat the work order as authorised so nothing changes.
  const authColumn = !!workOrder && "authorised_at" in workOrder;
  // On hold (migration 0097): the job leaves the calendar grid and the contractor's view until resumed.
  const holdColumn = !!workOrder && "on_hold" in workOrder;
  const [onHold, setOnHold] = useState(!!workOrder?.on_hold);
  const [holdOpen, setHoldOpen] = useState(false);
  const [holdReason, setHoldReason] = useState("");
  const [holdBusy, setHoldBusy] = useState(false);
  async function setHold(on: boolean) {
    if (!workOrder) return;
    setHoldBusy(true);
    const patch = on ? { on_hold: true, hold_reason: holdReason.trim() || null, held_at: new Date().toISOString() } : { on_hold: false, hold_reason: null, held_at: null };
    const { error: err } = await supabase.from("work_orders").update(patch).eq("id", workOrder.id);
    setHoldBusy(false);
    if (err) {
      setError(err.message?.includes("on_hold") ? "Couldn't save: run migration 0097 in Supabase first." : err.message);
      return;
    }
    setOnHold(on);
    setHoldOpen(false);
    setHoldReason("");
    logAudit(supabase, {
      eventType: "update",
      entityType: "work_order",
      entityId: workOrder.id,
      entityLabel: workOrder.wo_number,
      details: on ? `Put on hold${holdReason.trim() ? `: ${holdReason.trim()}` : ""}` : "Resumed from hold",
    });
    router.refresh();
  }
  const [authorising, setAuthorising] = useState(false);
  const [resending, setResending] = useState(false);
  const [resendNote, setResendNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [autoState, setAutoState] = useState<"idle" | "saving" | "saved" | "error">("idle");

  // If a column from a newer migration is missing, retry the write without it.
  async function tryWrite(row: Record<string, any>, run: (r: Record<string, any>) => PromiseLike<{ error: { message: string } | null }>) {
    let res = await run(row);
    for (const col of ["rate", "task_time"]) {
      if (res.error && new RegExp(`\\b${col}\\b`, "i").test(res.error.message)) {
        const { [col]: _drop, ...rest } = row;
        row = rest;
        res = await run(row);
      }
    }
    return res.error ? res.error.message : null;
  }

  /** Office-only internal notes live in their own staff-only table; only written when they change. */
  const savedInternal = useRef(internalNotes || "");
  async function saveInternalNotes(woId: string, text: string): Promise<string | null> {
    if (text === savedInternal.current) return null;
    const { error: nErr } = await supabase
      .from("work_order_internal_notes")
      .upsert({ work_order_id: woId, notes: text || null, updated_at: new Date().toISOString() });
    if (nErr) {
      return /work_order_internal_notes/i.test(nErr.message)
        ? "Couldn't save the internal notes: run migration 0106 in Supabase first."
        : nErr.message;
    }
    savedInternal.current = text;
    return null;
  }

  /** Writes the header and lines as they are on screen now. Returns an error message, or null. */
  async function persistExisting(): Promise<string | null> {
    if (!workOrder) return null;
    const { form: f, lineItems: items, mats: matItems } = latest.current;
    if (!f.wo_number.trim()) return "Please enter a work order number.";
    const { error: hErr } = await supabase
      .from("work_orders")
      .update({
        project_id: f.project_id || null,
        contractor_id: f.contractor_id || null,
        wo_number: f.wo_number.trim(),
        po_number: f.po_number || null,
        po_value: Number(f.po_value) || 0,
        entry_date: f.entry_date || null,
        completed_date: f.completed_date || null,
        jsa_received: f.jsa_received,
        notes: f.notes || null,
        // Site supervisor needs migration 0124; only sent when used (or already present) so saving still works before it is run.
        ...(hasSupervisor(f) || workOrder.site_supervisor_name !== undefined ? supervisorPatch(f) : {}),
      })
      .eq("id", workOrder.id);
    if (hErr) return /site_supervisor/.test(hErr.message) ? "Not saved: the site supervisor needs database update 0124 run first." : hErr.message;
    const nErr = await saveInternalNotes(workOrder.id, f.internal_notes);
    if (nErr) return nErr;

    const keep = new Set<string>([...items, ...matItems].filter((l) => l.id).map((l) => l.id as string));
    const gone = Array.from(savedIds.current).filter((id) => !keep.has(id));
    if (gone.length) {
      const { error: dErr } = await supabase.from("work_order_lines").delete().in("id", gone);
      if (dErr) return dErr.message;
      gone.forEach((id) => savedIds.current.delete(id));
    }

    const assigned = new Map<string, string>();
    for (let idx = 0; idx < items.length; idx++) {
      const l = items[idx];
      const row: Record<string, any> = {
        part_id: l.part_id || null,
        task_date: l.task_date || null,
        task_time: l.task_time || null,
        completed: !!l.completed,
        labour_item_id: l.labour_item_id || null,
        rate: Number(l.rate) || 0,
        qty: Number(l.qty) || 0,
        subcontractor_id: l.subcontractor_id || f.contractor_id || null,
        paid: !!l.paid,
        note: l.note || null,
        sort_order: idx,
      };
      if (l.id) {
        const err = await tryWrite(row, (r) => supabase.from("work_order_lines").update(r).eq("id", l.id as string));
        if (err) return err;
      } else {
        let newId: string | null = null;
        const err = await tryWrite({ ...row, work_order_id: workOrder.id }, async (r) => {
          const { data, error } = await supabase.from("work_order_lines").insert(r).select("id").single();
          if (data) newId = data.id;
          return { error };
        });
        if (err) return err;
        if (newId && l.uid) {
          assigned.set(l.uid, newId);
          savedIds.current.add(newId);
        }
      }
    }
    if (assigned.size) {
      setLineItems((prev) => prev.map((l) => (!l.id && l.uid && assigned.has(l.uid) ? { ...l, id: assigned.get(l.uid) } : l)));
    }

    // Bill-of-materials lines, saved after their task lines so they can point at them.
    const matAssigned = new Map<string, string>();
    for (let i = 0; i < matItems.length; i++) {
      const m = matItems[i];
      const parent = items.find((l) => l.uid === m.parent_uid);
      const parentId = parent?.id || (parent?.uid ? assigned.get(parent.uid) : undefined);
      if (!parent || !parentId) continue;
      const row = matRow(m, parentId, i, parent.part_id);
      if (m.id) {
        const { error: mErr } = await supabase.from("work_order_lines").update(row).eq("id", m.id);
        if (mErr) return mErr.message;
      } else {
        const { data, error: mErr } = await supabase.from("work_order_lines").insert({ ...row, work_order_id: workOrder.id }).select("id").single();
        if (mErr) return mErr.message;
        if (data) {
          matAssigned.set(m.uid, data.id);
          savedIds.current.add(data.id);
        }
      }
    }
    if (matAssigned.size) {
      setMats((prev) => prev.map((m) => (!m.id && matAssigned.has(m.uid) ? { ...m, id: matAssigned.get(m.uid) } : m)));
    }
    return null;
  }

  async function runAutoSave() {
    if (autoBusy.current) {
      autoAgain.current = true;
      return;
    }
    autoBusy.current = true;
    setAutoState("saving");
    const err = await persistExisting();
    if (err) {
      setError(err);
      setAutoState("error");
    } else {
      setError(null);
      setAutoState("saved");
    }
    autoBusy.current = false;
    if (autoAgain.current) {
      autoAgain.current = false;
      runAutoSave();
    }
  }

  useEffect(() => {
    if (isNew) return;
    if (firstRun.current) {
      firstRun.current = false;
      return;
    }
    const t = setTimeout(runAutoSave, 800);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form, lineItems, mats]);

  /** Office sign-off: from now on the contractor is alerted about this work order's job dates. */
  async function authorise(message = "") {
    if (!workOrder) return;
    setAuthorising(true);
    setError(null);
    while (autoBusy.current) await new Promise((r) => setTimeout(r, 100));
    const err = await persistExisting();
    if (err) {
      setError(err);
      setAuthorising(false);
      return;
    }
    const now = new Date().toISOString();
    const { error: aErr } = await supabase.from("work_orders").update({ authorised_at: now }).eq("id", workOrder.id);
    if (aErr) {
      setError(aErr.message);
      setAuthorising(false);
      return;
    }
    setAuthorisedAt(now);
    const { form: f, lineItems: items } = latest.current;
    const bySub: Record<string, Set<string>> = {};
    for (const l of items) {
      const sid = l.subcontractor_id || f.contractor_id;
      if (!l.task_date || !sid) continue;
      (bySub[sid] ||= new Set()).add(l.task_date);
      notified.current.add(`${sid}|${l.task_date}`);
    }
    const notifyItems = Object.entries(bySub).map(([subcontractor_id, d]) => ({ subcontractor_id, dates: Array.from(d) }));
    setResendNote(null);
    if (notifyItems.length > 0) {
      // Wait for the result so the office hears about a missing or refused email address straight away.
      try {
        const r = await fetch("/api/work-orders/notify", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ work_order_id: workOrder.id, items: notifyItems, message }),
        });
        const j = await r.json().catch(() => ({}));
        const problems: string[] = [];
        if (!r.ok) problems.push(j.error || "The email could not be sent.");
        if ((j.noEmail ?? []).length) problems.push(`Not emailed: no email address on file for ${(j.noEmail as string[]).join(", ")}. Add one on the Subcontractors page, then click Re-email contractor.`);
        if ((j.failed ?? []).length) problems.push(`Email refused for ${(j.failed as string[]).join(", ")}. Check the address, then click Re-email contractor.`);
        if (problems.length) setResendNote({ ok: false, text: problems.join(" ") });
        else if (j.sent) setResendNote({ ok: true, text: `Emailed ${(j.to as string[]).join(", ")}.` });
        else setResendNote({ ok: false, text: "Nothing was sent: there are no upcoming dates on this work order." });
      } catch (e: any) {
        setResendNote({ ok: false, text: e?.message || "Couldn't send the email. Click Re-email contractor to try again." });
      }
    }
    logAudit(supabase, {
      eventType: "update",
      entityType: "work_order",
      entityId: workOrder.id,
      entityLabel: f.wo_number.trim(),
      details: "Authorised — contractor emailed",
    });
    setAuthorising(false);
  }

  /** Email the contractor(s) their upcoming job dates again (after authorising). */
  async function resendToContractor(message = "") {
    if (!workOrder) return;
    setResending(true);
    setResendNote(null);
    while (autoBusy.current) await new Promise((r) => setTimeout(r, 100));
    const { form: f, lineItems: items } = latest.current;
    const bySub: Record<string, Set<string>> = {};
    for (const l of items) {
      const sid = l.subcontractor_id || f.contractor_id;
      if (!l.task_date || !sid) continue;
      (bySub[sid] ||= new Set()).add(l.task_date);
    }
    const notifyItems = Object.entries(bySub).map(([subcontractor_id, d]) => ({ subcontractor_id, dates: Array.from(d) }));
    if (notifyItems.length === 0) {
      setResendNote({ ok: false, text: "No scheduled dates on this work order to send." });
      setResending(false);
      return;
    }
    try {
      const r = await fetch("/api/work-orders/notify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ work_order_id: workOrder.id, items: notifyItems, resend: true, message }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) setResendNote({ ok: false, text: j.error || "Couldn't send the email." });
      else if (!j.sent) setResendNote({ ok: false, text: (j.noEmail ?? []).length ? `Nothing sent: no email address on file for ${(j.noEmail as string[]).join(", ")}.` : "Nothing sent: there are no upcoming dates on this work order." });
      else setResendNote({ ok: !(j.failed ?? []).length, text: `Emailed ${(j.to as string[]).join(", ")}.${(j.noEmail ?? []).length ? ` No email on file for ${(j.noEmail as string[]).join(", ")}.` : ""}${(j.failed ?? []).length ? ` Refused: ${(j.failed as string[]).join(", ")}.` : ""}` });
    } catch (e: any) {
      setResendNote({ ok: false, text: e?.message || "Couldn't send the email." });
    }
    setResending(false);
  }

  async function saveExisting() {
    setSaving(true);
    setError(null);
    while (autoBusy.current) await new Promise((r) => setTimeout(r, 100));
    const err = await persistExisting();
    setSaving(false);
    if (err) {
      setError(err);
      return;
    }
    // Alert contractors about job dates that are new since they were last told (fire and forget).
    try {
      const { form: f, lineItems: items } = latest.current;
      const fresh: Record<string, string[]> = {};
      for (const l of items) {
        const sid = l.subcontractor_id || f.contractor_id;
        if (!l.task_date || !sid) continue;
        const k = `${sid}|${l.task_date}`;
        if (notified.current.has(k)) continue;
        notified.current.add(k);
        (fresh[sid] ||= []).push(l.task_date);
      }
      const notifyItems = Object.entries(fresh).map(([subcontractor_id, dates]) => ({ subcontractor_id, dates }));
      const names = notifyItems.map((n) => subById[n.subcontractor_id]?.name || "the contractor").join(", ");
      // Never email automatically: ask first, naming who would be emailed.
      if (notifyItems.length > 0 && window.confirm(`Email ${names} about the new job dates?\n\nOK = send email, Cancel = don't email.`)) {
        fetch("/api/work-orders/notify", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ work_order_id: workOrder!.id, items: notifyItems }),
          keepalive: true,
        }).catch(() => {});
      }
    } catch {}
    logAudit(supabase, {
      eventType: "update",
      entityType: "work_order",
      entityId: workOrder!.id,
      entityLabel: latest.current.form.wo_number.trim(),
    });
    router.push(`/dashboard/work-orders/${workOrder!.id}`);
    router.refresh();
  }

  /** Choosing the quote also brings in its site supervisor, unless one is already filled in here. */
  async function pickProject(id: string) {
    setForm((f) => ({ ...f, project_id: id }));
    if (!id || hasSupervisor(latest.current.form)) return;
    const { data, error: e } = await supabase
      .from("projects")
      .select("site_supervisor_name, site_supervisor_phone, site_supervisor_email")
      .eq("id", id)
      .maybeSingle();
    if (e || !data || !hasSupervisor(supervisorFrom(data))) return;
    setForm((f) => (f.project_id === id && !hasSupervisor(f) ? { ...f, ...supervisorFrom(data) } : f));
  }

  async function save() {
    if (!isNew) return saveExisting();
    if (!form.wo_number.trim()) {
      setError("Please enter a work order number.");
      return;
    }
    setSaving(true);
    setError(null);

    const payload = {
      project_id: form.project_id || null,
      contractor_id: form.contractor_id || null,
      wo_number: form.wo_number.trim(),
      po_number: form.po_number || null,
      po_value: Number(form.po_value) || 0,
      entry_date: form.entry_date || null,
      completed_date: form.completed_date || null,
      jsa_received: form.jsa_received,
      notes: form.notes || null,
      ...(hasSupervisor(form) ? supervisorPatch(form) : {}),
    };

    let workOrderId: string | undefined;

    if (isNew) {
      const { data, error: insertErr } = await supabase.from("work_orders").insert(payload).select().single();
      if (insertErr || !data) {
        setError(
          insertErr && /site_supervisor/.test(insertErr.message)
            ? "Not saved: the site supervisor needs database update 0124 run first."
            : insertErr?.message || "Failed to create work order."
        );
        setSaving(false);
        return;
      }
      workOrderId = data.id;
    } else {
      const { error: updateErr } = await supabase.from("work_orders").update(payload).eq("id", workOrderId);
      if (updateErr) {
        setError(updateErr.message);
        setSaving(false);
        return;
      }
    }

    const rowsToInsert = lineItems.map((l, idx) => ({
      work_order_id: workOrderId,
      part_id: l.part_id || null,
      task_date: l.task_date || null,
      // Only sent when set, so saving still works before migration 0039 is run.
      ...(l.task_time ? { task_time: l.task_time } : {}),
      completed: !!l.completed,
      labour_item_id: l.labour_item_id || null,
      rate: Number(l.rate) || 0,
      qty: Number(l.qty) || 0,
      subcontractor_id: l.subcontractor_id || form.contractor_id || null,
      paid: !!l.paid,
      note: l.note || null,
      sort_order: idx,
    }));

    if (rowsToInsert.length > 0) {
      let { error: linesErr } = await supabase.from("work_order_lines").insert(rowsToInsert);
      // Before migration 0045 is run there is no rate column: save without it (pay then follows the product's rate).
      if (linesErr && /\brate\b/i.test(linesErr.message)) {
        ({ error: linesErr } = await supabase
          .from("work_order_lines")
          .insert(rowsToInsert.map(({ rate: _r, ...rest }) => rest)));
      }
      if (linesErr) {
        setError(linesErr.message);
        setSaving(false);
        return;
      }
      // Bill-of-materials lines point at their task line, so look the new task lines up by position.
      if (mats.length > 0) {
        const { data: saved } = await supabase.from("work_order_lines").select("id, sort_order").eq("work_order_id", workOrderId);
        const idBySort = new Map(((saved ?? []) as any[]).map((r) => [r.sort_order as number, r.id as string]));
        const matRows = mats
          .map((m, i) => {
            const pIdx = lineItems.findIndex((l) => l.uid === m.parent_uid);
            const pid = pIdx >= 0 ? idBySort.get(pIdx) : undefined;
            return pid ? { ...matRow(m, pid, i, lineItems[pIdx].part_id), work_order_id: workOrderId } : null;
          })
          .filter(Boolean);
        if (matRows.length) {
          const { error: mErr } = await supabase.from("work_order_lines").insert(matRows as any[]);
          if (mErr) window.alert(`Work order saved, but the materials (bill of materials) weren't: ${mErr.message}`);
        }
      }
    }

    // The work order now exists, so a failed internal-notes write is reported but doesn't stop the save.
    if (workOrderId && form.internal_notes.trim()) {
      const nErr = await saveInternalNotes(workOrderId, form.internal_notes);
      if (nErr) window.alert(`Work order saved, but: ${nErr}`);
    }

    setSaving(false);
    // Alert contractors about job dates that are new on this save (fire and forget).
    try {
      const before = new Set(lines.filter((l) => l.task_date).map((l) => `${l.subcontractor_id || ""}|${l.task_date}`));
      const fresh: Record<string, string[]> = {};
      for (const r of rowsToInsert) {
        if (!r.task_date || !r.subcontractor_id) continue;
        if (before.has(`${r.subcontractor_id}|${r.task_date}`)) continue;
        (fresh[r.subcontractor_id] ||= []).push(r.task_date);
      }
      const items = Object.entries(fresh).map(([subcontractor_id, dates]) => ({ subcontractor_id, dates }));
      if (items.length > 0) {
        fetch("/api/work-orders/notify", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ work_order_id: workOrderId, items }),
          keepalive: true,
        }).catch(() => {});
      }
    } catch {}
    logAudit(supabase, {
      eventType: isNew ? "create" : "update",
      entityType: "work_order",
      entityId: workOrderId,
      entityLabel: form.wo_number.trim(),
    });
    router.push(`/dashboard/work-orders/${workOrderId}`);
    router.refresh();
  }

  async function toggleArchive() {
    if (!workOrder) return;
    if (!workOrder.archived && !confirm(`Archive work order ${workOrder.wo_number}?`)) return;
    await supabase.from("work_orders").update({ archived: !workOrder.archived }).eq("id", workOrder.id);
    logAudit(supabase, {
      eventType: workOrder.archived ? "update" : "delete",
      entityType: "work_order",
      entityId: workOrder.id,
      entityLabel: workOrder.wo_number,
      details: workOrder.archived ? "Restored" : "Archived",
    });
    router.push("/dashboard/work-orders");
    router.refresh();
  }

  return (
    <div>
      {!isNew && onHold && (
        <div className="mb-4 flex flex-wrap items-center gap-3 rounded-lg border-2 border-dashed border-[#d9b800] px-4 py-3 text-sm font-semibold" style={{ background: "#fff4c2", color: "#5c4d00" }}>
          <span>⏸ ON HOLD{workOrder!.hold_reason ? `: ${workOrder!.hold_reason}` : ""}. It is off the calendar and the contractor can&apos;t see it.</span>
          <button onClick={() => setHold(false)} disabled={holdBusy} className="rounded-lg px-3 py-1 text-sm font-semibold disabled:opacity-60" style={{ background: "#1f1e1b", color: "#fff" }}>
            {holdBusy ? "Saving…" : "Resume"}
          </button>
        </div>
      )}
      {!isNew && holdColumn && !onHold && holdOpen && (
        <div className="mb-4 rounded-lg border-2 border-dashed border-[#d9b800] p-3 text-sm" style={{ background: "#fff4c2", color: "#5c4d00" }}>
          <div className="font-semibold">Put {workOrder!.wo_number} on hold?</div>
          <div className="mt-1">It comes off the calendar and the contractor can&apos;t see it until you resume it.</div>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <input
              className="min-w-[240px] flex-1 rounded-lg border border-[#d9b800] px-3 py-2"
              style={{ background: "#fff", color: "#1f1e1b" }}
              placeholder="Reason, e.g. waiting on plans / wet slab / builder delay"
              value={holdReason}
              onChange={(e) => setHoldReason(e.target.value)}
            />
            <button onClick={() => setHold(true)} disabled={holdBusy} className="rounded-lg px-4 py-2 font-semibold disabled:opacity-60" style={{ background: "#1f1e1b", color: "#fff" }}>
              {holdBusy ? "Saving…" : "Put on hold"}
            </button>
            <button onClick={() => setHoldOpen(false)} className="px-2 hover:underline">
              Cancel
            </button>
          </div>
        </div>
      )}
      {!isNew && authColumn && !authorisedAt && !workOrder!.archived && (
        <div style={{ background: "#fdecec", color: "#7f1d1d" }} className="mb-4 rounded-lg border-2 border-[#b91c1c] px-4 py-3 text-sm font-semibold">
          ⚠ Not authorised yet. The contractor can&apos;t see this job on their calendar and hasn&apos;t been emailed. Use &quot;Authorise &amp; email contractor&quot; below when it&apos;s ready.
        </div>
      )}
      {isNew && skippedOptionLines > 0 && (
        <div style={{ background: "#fff4c2", color: "#5c4d00" }} className="mb-4 rounded-lg border-2 border-[#d9b800] px-4 py-3 text-sm font-semibold">
          ⚠ {skippedOptionLines} quote line{skippedOptionLines === 1 ? " was" : "s were"} left off because {skippedOptionLines === 1 ? "it sits" : "they sit"} in an Option that hasn&apos;t been accepted on the quote. If the customer has accepted it, tick the option as accepted on the quote first, then create the work order again.
        </div>
      )}
      {workOrder && Number(form.po_value) < 0 && (
        <div style={{ background: "#fdecec", color: "#7f1d1d" }} className="mb-4 rounded-lg border-2 border-[#b91c1c] px-4 py-3 text-sm font-semibold">
          ⚠ P/O value is negative. This usually means no quote lines came across (for example they&apos;re all in an un-accepted Option) and only the quote&apos;s discount/adjustment did. Check the quote, then fix the P/O value or recreate the work order.
        </div>
      )}
      {isNew && dupOpen && dupes.length > 0 && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" role="alertdialog" aria-label="Duplicate work order">
          <div className="w-full max-w-md overflow-hidden rounded-xl border-2 border-[#c1272d] bg-[var(--surface)] shadow-2xl">
            <div className="bg-[#c1272d] px-4 py-3 text-base font-bold text-white">⛔ STOP: duplicate work order</div>
            <div className="grid gap-3 px-4 py-4 text-sm">
              <div className="text-xl font-extrabold text-[#e5484d]">
                {dupes.map((d) => d.wo_number).join(", ")} already {dupes.length > 1 ? "exist" : "exists"}
              </div>
              <div className="text-[var(--muted)]">This quote already has {dupes.length > 1 ? "work orders" : "a work order"}. Creating another can double up stock and contractor pay.</div>
              <div className="grid gap-2">
                {dupes.map((d) => (
                  <div key={d.id} className="flex items-center justify-between gap-3 rounded-lg border border-[#c1272d]/50 bg-[#c1272d]/10 px-3 py-2">
                    <div>
                      <div className="font-bold">{d.wo_number}{d.archived ? " (archived)" : ""}</div>
                      <div className="text-xs text-[var(--muted)]">
                        {d.entry_date ? `Booked ${d.entry_date.split("-").reverse().join("/")}` : "No booking date"}
                        {(Array.isArray(d.subcontractors) ? d.subcontractors[0]?.name : d.subcontractors?.name) ? ` · ${Array.isArray(d.subcontractors) ? d.subcontractors[0]?.name : d.subcontractors?.name}` : ""}
                        {d.po_value ? ` · $${Number(d.po_value).toLocaleString("en-AU")}` : ""}
                      </div>
                    </div>
                    <Link href={`/dashboard/work-orders/${d.id}`} className="shrink-0 rounded-lg bg-[#c1272d] px-3 py-1.5 text-xs font-semibold text-white">View</Link>
                  </div>
                ))}
              </div>
              <label className="flex items-start gap-2">
                <input type="checkbox" className="mt-1" checked={dupAck} onChange={(e) => setDupAck(e.target.checked)} />
                <span>I know there is already one and still need another work order for this quote.</span>
              </label>
            </div>
            <div className="flex flex-wrap justify-end gap-2 border-t border-[var(--border)] px-4 py-3">
              <Link href="/dashboard/work-orders" className="rounded-lg border border-[var(--border)] px-4 py-2 text-sm font-medium">Go back</Link>
              <button type="button" disabled={!dupAck} onClick={createNumbered} className="rounded-lg bg-[#c1272d] px-4 py-2 text-sm font-semibold text-white disabled:opacity-40">
                Create another work order
              </button>
            </div>
          </div>
        </div>
      )}
      <div className="flex items-center justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-x-4">
            <Link href="/dashboard/work-orders" className="text-sm text-[var(--muted)] hover:underline">
              &larr; Work orders
            </Link>
            {form.project_id && (
              <Link href={`/dashboard/quotes/${form.project_id}`} className="text-sm font-medium text-accent hover:underline">
                &larr; Back to quote{(() => { const q = projects.find((x) => x.id === form.project_id); return q ? ` ${quoteLabel(q)}` : ""; })()}
              </Link>
            )}
          </div>
          <h1 className="mt-1 text-2xl font-bold">
            {isNew ? "New work order" : `Work order ${workOrder!.wo_number}`}
          </h1>
        </div>
        <div className="flex items-center gap-3">
          {!isNew && isAdmin && (
            <button onClick={toggleArchive} className="text-sm text-[var(--muted)] hover:underline">
              {workOrder!.archived ? "Restore" : "Archive"}
            </button>
          )}
          {!isNew && (
            <Link
              href={`/dashboard/work-orders/${workOrder!.id}/picking-slip`}
              className="rounded-lg border border-[var(--border)] px-4 py-2 text-sm font-medium hover:border-accent"
            >
              Picking slip
            </Link>
          )}
          {!isNew && isAdmin && (
            <Link
              href={`/dashboard/work-orders/${workOrder!.id}/purchase-order`}
              className="rounded-lg border border-[var(--border)] px-4 py-2 text-sm font-medium hover:border-accent"
            >
              Purchase order
            </Link>
          )}
          {!isNew && holdColumn && !onHold && !workOrder!.archived && (
            <button onClick={() => setHoldOpen(true)} className="rounded-lg border border-[#d9b800] px-4 py-2 text-sm font-medium hover:bg-[#fff4c2] hover:text-[#5c4d00]">
              Put on hold
            </button>
          )}
          {!isNew && (
            <Link
              href={`/dashboard/work-orders/${workOrder!.id}/picking-slip/print`}
              className="rounded-lg border border-[var(--border)] px-4 py-2 text-sm font-medium hover:border-accent"
            >
              Print picking slip
            </Link>
          )}
          {!isNew && (
            <Link
              href={`/dashboard/work-orders/${workOrder!.id}/print?download=1`}
              className="rounded-lg border border-[var(--border)] px-4 py-2 text-sm font-medium hover:border-accent"
              title="Saves the work order as a PDF you can email to the contractor"
            >
              Download PDF
            </Link>
          )}
          {!isNew && distinctLineContractorIds.length <= 1 && (
            <Link
              href={`/dashboard/work-orders/${workOrder!.id}/print`}
              className="rounded-lg border border-[var(--border)] px-4 py-2 text-sm font-medium hover:border-accent"
            >
              Print preview
            </Link>
          )}
          {!isNew && distinctLineContractorIds.length > 1 && (
            <div className="flex items-center gap-2">
              <span className="text-xs text-[var(--muted)]">Print preview (save first):</span>
              {distinctLineContractorIds.map((id) => (
                <Link
                  key={id}
                  href={`/dashboard/work-orders/${workOrder!.id}/print?contractor_id=${id}`}
                  className="rounded-lg border border-[var(--border)] px-3 py-2 text-sm font-medium hover:border-accent"
                >
                  {subById[id]?.name || "—"}
                </Link>
              ))}
            </div>
          )}
          <button
            onClick={save}
            disabled={saving}
            className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white disabled:opacity-60"
          >
            {saving ? "Saving..." : isNew ? "Save work order" : "Save & close"}
          </button>
          {!isNew && authColumn && !authorisedAt && (
            <button
              onClick={() => setEmailBox({ mode: "authorise", text: "" })}
              disabled={authorising}
              className="rounded-lg bg-[#1f6b35] px-4 py-2 text-sm font-medium text-white disabled:opacity-60"
              title="Until you authorise, the contractor is not emailed and the job is not on their schedule."
            >
              {authorising ? "Authorising..." : "Authorise & email contractor"}
            </button>
          )}
          {!isNew && authColumn && authorisedAt && (
            <span className="text-xs text-[var(--muted)]">Authorised {new Date(authorisedAt).toLocaleDateString("en-AU")}</span>
          )}
          {!isNew && authColumn && authorisedAt && (
            <button
              onClick={() => setEmailBox({ mode: "resend", text: "" })}
              disabled={resending}
              className="rounded-lg border border-[var(--border)] px-4 py-2 text-sm font-medium hover:border-accent disabled:opacity-60"
              title="Email the contractor their upcoming job dates again"
            >
              {resending ? "Sending..." : "Re-email contractor"}
            </button>
          )}
          {emailBox && (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={() => setEmailBox(null)}>
              <div className="w-full max-w-md rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 shadow-xl" onClick={(e) => e.stopPropagation()}>
                <h3 className="text-base font-bold">{emailBox.mode === "authorise" ? "Authorise & email contractor" : "Re-email contractor"}</h3>
                <p className="mt-1 text-xs text-[var(--muted)]">
                  {emailBox.mode === "authorise"
                    ? "The contractor(s) are emailed their job dates and the job appears on their schedule."
                    : "The contractor(s) are emailed their upcoming job dates again."}
                </p>
                <label className="mt-3 block text-sm font-medium">
                  Message to the contractor <span className="font-normal text-[var(--muted)]">(optional)</span>
                  <textarea
                    autoFocus
                    rows={5}
                    maxLength={2000}
                    placeholder="e.g. Access is via the side gate. Please call the builder on arrival."
                    className="mt-1 w-full rounded-lg border border-[var(--border)] px-3 py-2 text-sm font-normal"
                    value={emailBox.text}
                    onChange={(e) => setEmailBox({ ...emailBox, text: e.target.value })}
                  />
                </label>
                <p className="mt-1 text-xs text-[var(--muted)]">Shown at the top of the email. Leave it empty to send as normal.</p>
                <div className="mt-3 flex justify-end gap-2">
                  <button type="button" onClick={() => setEmailBox(null)} className="rounded-lg border border-[var(--border)] px-4 py-2 text-sm">Cancel</button>
                  <button
                    type="button"
                    onClick={() => {
                      const { mode, text } = emailBox;
                      setEmailBox(null);
                      if (mode === "authorise") authorise(text);
                      else resendToContractor(text);
                    }}
                    className="rounded-lg bg-[#1f6b35] px-4 py-2 text-sm font-medium text-white"
                  >
                    Send email
                  </button>
                </div>
              </div>
            </div>
          )}
          {resendNote && <span className={`text-xs ${resendNote.ok ? "text-green-700" : "text-red-700"}`}>{resendNote.text}</span>}
          {!isNew && (
            <span className={`text-xs ${autoState === "error" ? "text-red-700" : "text-[var(--muted)]"}`}>
              {autoState === "saving" && "Saving…"}
              {autoState === "saved" && "All changes saved"}
              {autoState === "error" && "Auto-save failed"}
              {autoState === "idle" && "Changes save automatically"}
            </span>
          )}
        </div>
      </div>

      {!isNew && progress && <JobProgressStrip workOrderId={workOrder!.id} swms={progress.swms} inspections={progress.inspections} siteVisits={progress.siteVisits} canInspect={canInspect} />}

      {error && (
        <div className="mt-4 rounded-lg border border-red-300 bg-red-50 px-4 py-2 text-sm text-red-900">
          {error}
        </div>
      )}

      <div className="mt-6 grid grid-cols-1 gap-4 rounded-xl border border-[var(--border)] p-5 sm:grid-cols-2">
        <label className="flex flex-col gap-1 text-sm">
          Job
          <select
            className="rounded-lg border border-[var(--border)] px-3 py-2"
            value={form.project_id}
            onChange={(e) => pickProject(e.target.value)}
          >
            <option value="">Select job / quote...</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {quoteLabel(p)} — {p.customers?.name || "—"} — {p.address}
                {p.suburb ? `, ${p.suburb}` : ""}
              </option>
            ))}
          </select>
          {(() => {
            const pj = projects.find((x) => x.id === form.project_id);
            if (!pj || !(pj.address || pj.suburb)) return null;
            return (
              <div className="mt-1 flex flex-wrap items-center gap-x-3 text-xs text-[var(--muted)]">
                <span>{[pj.address, pj.suburb].filter(Boolean).join(", ")}</span>
                <MapsLink address={pj.address} suburb={pj.suburb} />
              </div>
            );
          })()}
        </label>
        <label className="flex flex-col gap-1 text-sm">
          Contractor
          <select
            className="rounded-lg border border-[var(--border)] px-3 py-2"
            value={form.contractor_id}
            onChange={(e) => setContractor(e.target.value)}
          >
            <option value="">Select contractor...</option>
            {subs.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
          {selectedContractor && (
            <div className="mt-1 text-xs text-[var(--muted)]">
              {[selectedContractor.phone, selectedContractor.email].filter(Boolean).join(" · ") ||
                "No mobile/email on file for this contractor."}
            </div>
          )}
        </label>

        <div className="flex flex-col gap-4">
        <label className="flex flex-col gap-1 text-sm">
          Work order # <span className="text-xs font-normal text-[var(--muted)]">(from the quote)</span>
          <input
            className="rounded-lg border border-[var(--border)] px-3 py-2"
            value={form.wo_number}
            onChange={(e) => setForm({ ...form, wo_number: e.target.value })}
            placeholder="e.g. QW1001"
          />
        </label>
        <div className="grid grid-cols-2 gap-4">
          <label className="flex flex-col gap-1 text-sm">
            Booking date
            <input
              type="date"
              className="rounded-lg border border-[var(--border)] px-3 py-2"
              value={form.entry_date}
              onChange={(e) => changeBookingDate(e.target.value)}
            />
          </label>
          {(() => {
            const off = Array.from(new Set(lineItems.map((l) => l.task_date).filter((d) => d && d !== form.entry_date))).sort() as string[];
            if (!form.entry_date || off.length === 0) return null;
            const dmy = (d: string) => d.split("-").reverse().join("/");
            return (
              <div className="col-span-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                Task lines are dated {off.map(dmy).join(", ")}. The Calendar shows the job on the task line dates, not the booking date.{" "}
                <button type="button" onClick={moveAllTaskDates} className="font-semibold underline">
                  Move all task lines to {dmy(form.entry_date)}
                </button>
              </div>
            );
          })()}
          <label className="flex flex-col gap-1 text-sm">
            Completed date
            <input
              type="date"
              className="rounded-lg border border-[var(--border)] px-3 py-2"
              value={form.completed_date}
              onChange={(e) => setForm({ ...form, completed_date: e.target.value })}
            />
          </label>
        </div>
        </div>

        <div className="flex flex-col gap-4">
          <label className="flex flex-col gap-1 text-sm">
            P/O value ($) <span className="text-xs font-normal text-[var(--muted)]">(from the quote)</span>
            <input
              type="number"
              step="0.01"
              className="rounded-lg border border-[var(--border)] px-3 py-2"
              value={form.po_value}
              onChange={(e) => setForm({ ...form, po_value: Number(e.target.value) })}
            />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            <span>
              Internal notes <span className="text-xs font-normal text-[var(--muted)]">(office only — never shown to the contractor)</span>
            </span>
            <textarea
              className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2"
              rows={3}
              value={form.internal_notes}
              onChange={(e) => setForm({ ...form, internal_notes: e.target.value })}
              placeholder="e.g. builder wants a call before the crew arrives, price agreed by phone..."
            />
          </label>
        </div>

        <label className="flex items-center gap-2 text-sm sm:col-span-2">
          <input
            type="checkbox"
            checked={form.jsa_received}
            onChange={(e) => setForm({ ...form, jsa_received: e.target.checked })}
          />
          JSA received (paper/other, kept as a fallback)
        </label>

        {!isNew && workOrder && (
          <div className="flex flex-wrap gap-2 sm:col-span-2">
            <Link
              href={`/dashboard/swms/new?work_order_id=${workOrder.id}${canInspect ? "" : "&start=1"}`}
              className="inline-block rounded-lg border border-[var(--border)] px-3 py-2 text-sm font-medium hover:border-[var(--brand-gold-dark)]"
            >
              + Start a digital SWMS / JSA for this work order
            </Link>
            {canInspect && (
              <Link
                href={`/dashboard/inspections/new?work_order_id=${workOrder.id}`}
                className="inline-block rounded-lg border border-[var(--border)] px-3 py-2 text-sm font-medium hover:border-[var(--brand-gold-dark)]"
              >
                + New inspection report
              </Link>
            )}
          </div>
        )}

        <div className="grid gap-3 rounded-lg border border-[var(--border)] p-3 sm:col-span-2 sm:grid-cols-3">
          <p className="text-xs font-medium uppercase text-[var(--muted)] sm:col-span-3">
            Site supervisor{" "}
            <span className="font-normal normal-case">(from the quote — the contractor sees this; change it here if it&apos;s someone else for this job)</span>
          </p>
          <label className="flex flex-col gap-1 text-sm">
            Name
            <input
              className="rounded-lg border border-[var(--border)] px-3 py-2"
              value={form.site_supervisor_name}
              onChange={(e) => setForm({ ...form, site_supervisor_name: e.target.value })}
            />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            <span className="flex items-center justify-between gap-2">Phone <CallLink phone={form.site_supervisor_phone} /></span>
            <input
              type="tel"
              className="rounded-lg border border-[var(--border)] px-3 py-2"
              value={form.site_supervisor_phone}
              onChange={(e) => setForm({ ...form, site_supervisor_phone: e.target.value })}
            />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            Email
            <input
              type="email"
              className="rounded-lg border border-[var(--border)] px-3 py-2"
              value={form.site_supervisor_email}
              onChange={(e) => setForm({ ...form, site_supervisor_email: e.target.value })}
            />
          </label>
        </div>

        <label className="flex flex-col gap-1 text-sm sm:col-span-2">
          <span>
            Work order notes <span className="text-xs font-normal text-[var(--muted)]">(the contractor sees these)</span>
          </span>
          <textarea
            className="rounded-lg border border-[var(--border)] px-3 py-2"
            rows={2}
            value={form.notes}
            onChange={(e) => setForm({ ...form, notes: e.target.value })}
          />
        </label>
      </div>

      <div className="mt-6">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-lg font-bold">Task lines</h2>
            <p className="text-xs text-[var(--muted)]">
              Dates follow the Booking date; change a line's date if it is on a different day. Need more than one contractor on the same product? Use "Duplicate" on that line, split the m²
              between the copies, and set each one's Contractor. Drag a line by its ⠿ handle, or use ▲ ▼, to change the order.
            </p>
          </div>
          <button onClick={addLine} className="text-sm text-accent hover:underline">
            + Add task
          </button>
        </div>

        {(() => {
          const COLS =
            "lg:grid-cols-[minmax(0,2.6fr)_minmax(0,1.6fr)_8.5rem_5.5rem_5rem_6rem_3.5rem_3.5rem_9rem]";
          const inp = "w-full min-w-0 rounded-lg border border-[var(--border)] px-2 py-1.5 text-xs";
          const lab = "mb-0.5 block text-[10px] font-semibold uppercase tracking-wide text-[var(--muted)] lg:hidden";
          return (
            <div className="mt-3 rounded-xl border border-[var(--border)]">
              <div className="hidden gap-2 rounded-t-xl bg-[#f2f0ec] px-3 py-2 lg:flex">
              <span className="w-6 shrink-0" />
              <div
                className={`grid min-w-0 flex-1 gap-2 text-center text-[11px] font-semibold uppercase text-[var(--muted)] ${COLS}`}
              >
                <span className="text-center">Product</span>
                <span className="text-center">Contractor</span>
                <span className="text-center">Date</span>
                <span className="text-center">Time</span>
                <span className="text-center">m²</span>
                <span className="text-center">Contractor $</span>
                <span className="text-center">Done</span>
                <span className="text-center">Paid</span>
                <span />
              </div>
              </div>
              {lineItems.map((l, idx) => {
                const arrowBtn =
                  "flex h-5 w-6 items-center justify-center rounded text-[11px] leading-none text-[var(--muted)] hover:bg-[#f2f0ec] hover:text-[var(--fg,inherit)] disabled:opacity-25 disabled:hover:bg-transparent";
                const dropLine =
                  dragFrom !== null && dragOver === idx && dragFrom !== idx
                    ? dragFrom < idx
                      ? "shadow-[inset_0_-3px_0_0_var(--accent,#2563eb)]"
                      : "shadow-[inset_0_3px_0_0_var(--accent,#2563eb)]"
                    : "";
                return (
                  <div
                    key={l.uid ?? idx}
                    draggable={dragArmed === idx}
                    onDragStart={(e) => {
                      setDragFrom(idx);
                      e.dataTransfer.effectAllowed = "move";
                      e.dataTransfer.setData("text/plain", String(idx));
                    }}
                    onDragOver={(e) => {
                      if (dragFrom === null) return;
                      e.preventDefault();
                      e.dataTransfer.dropEffect = "move";
                      if (dragOver !== idx) setDragOver(idx);
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      if (dragFrom !== null) moveLine(dragFrom, idx);
                      endDrag();
                    }}
                    onDragEnd={endDrag}
                    className={`flex gap-2 border-t border-[var(--border)] px-3 py-2 first:border-t-0 lg:first:border-t ${dragFrom === idx ? "opacity-40" : ""} ${dropLine}`}
                  >
                    <div className="flex w-6 shrink-0 flex-col items-center justify-start gap-0.5 pt-1 lg:justify-center lg:pt-0">
                      <button
                        type="button"
                        className={arrowBtn}
                        onClick={() => moveLine(idx, idx - 1)}
                        disabled={idx === 0}
                        title="Move this line up"
                        aria-label="Move line up"
                      >
                        ▲
                      </button>
                      <span
                        className="hidden h-5 w-6 cursor-grab select-none items-center justify-center text-base leading-none text-[var(--muted)] active:cursor-grabbing lg:flex"
                        onMouseDown={() => setDragArmed(idx)}
                        onMouseUp={() => setDragArmed(null)}
                        title="Drag to move this line"
                        aria-hidden
                      >
                        ⠿
                      </span>
                      <button
                        type="button"
                        className={arrowBtn}
                        onClick={() => moveLine(idx, idx + 1)}
                        disabled={idx === lineItems.length - 1}
                        title="Move this line down"
                        aria-label="Move line down"
                      >
                        ▼
                      </button>
                    </div>
                    <div className="min-w-0 flex-1">
                    <div className={`grid grid-cols-2 items-end gap-2 sm:grid-cols-4 lg:items-center ${COLS}`}>
                      <div className="col-span-2 sm:col-span-4 lg:col-span-1">
                        <span className={lab}>Product</span>
                        <PartPicker
                          parts={selectableParts}
                          value={l.part_id || null}
                          onChange={(id) =>
                            updateLine(idx, {
                              part_id: id,
                              rate: id ? partById[id]?.installer_rate_per_m2 ?? 0 : 0,
                              labour_item_id: null,
                            })
                          }
                        />
                      </div>
                      <label className="col-span-2 sm:col-span-2 lg:col-span-1">
                        <span className={lab}>Contractor</span>
                        <select
                          className={inp}
                          value={l.subcontractor_id || ""}
                          onChange={(e) => updateLine(idx, { subcontractor_id: e.target.value || null })}
                        >
                          <option value="">(use WO contractor)</option>
                          {subs.map((s) => (
                            <option key={s.id} value={s.id}>
                              {s.name}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label>
                        <span className={lab}>Date</span>
                        <input
                          type="date"
                          className={inp}
                          value={l.task_date || ""}
                          onChange={(e) => updateLine(idx, { task_date: e.target.value })}
                        />
                      </label>
                      <label>
                        <span className={lab}>Time</span>
                        <input
                          type="time"
                          className={inp}
                          value={(l.task_time || "").slice(0, 5)}
                          onChange={(e) => updateLine(idx, { task_time: e.target.value })}
                        />
                      </label>
                      <label>
                        <span className={lab}>m²</span>
                        <input
                          type="number"
                          step="0.01"
                          className={inp + " text-center"}
                          value={l.qty}
                          onChange={(e) => updateLine(idx, { qty: Number(e.target.value) })}
                        />
                        {l.part_id && woLinePacks(l.qty, partById[l.part_id]) !== null && (
                          <span className="mt-0.5 block text-center text-[11px] text-[var(--muted)]">
                            {woLinePacks(l.qty, partById[l.part_id])} packs
                          </span>
                        )}
                      </label>
                      <div className="text-center text-sm font-medium">
                        <span className={lab}>Contractor $</span>
                        {fmtCurrency((Number(l.qty) || 0) * (Number(l.rate) || 0))}
                      </div>
                      <label className="flex items-center justify-center gap-1 text-xs lg:justify-center">
                        <span className="lg:hidden">Done</span>
                        <input
                          type="checkbox"
                          checked={!!l.completed}
                          onChange={(e) => updateLine(idx, { completed: e.target.checked })}
                        />
                      </label>
                      <label className="flex items-center justify-center gap-1 text-xs lg:justify-center">
                        <span className="lg:hidden">Paid</span>
                        <input
                          type="checkbox"
                          checked={!!l.paid}
                          onChange={(e) => updateLine(idx, { paid: e.target.checked })}
                        />
                      </label>
                      <div className="flex items-center justify-end gap-3 text-xs whitespace-nowrap">
                        <button
                          onClick={() => duplicateLine(idx)}
                          className="text-accent hover:underline"
                          title="Duplicate this line to split it across another contractor"
                        >
                          Duplicate
                        </button>
                        <button onClick={() => removeLine(idx)} className="text-[var(--muted)] hover:underline">
                          Remove
                        </button>
                      </div>
                    </div>
                    {mats
                      .filter((m) => m.parent_uid === l.uid)
                      .map((m) => {
                        const p = partById[m.part_id];
                        const cov = Number(p?.coverage_m2) || 0;
                        const unit = packUnits[m.part_id] || "pack";
                        const packs = cov > 0 ? Math.ceil(m.qty / cov - 1e-9) : m.qty;
                        return (
                          <div key={m.uid} className="mt-1.5 flex flex-wrap items-center gap-2 rounded-lg border border-dashed border-[var(--border)] px-2 py-1 text-xs">
                            <span className="font-semibold text-[var(--muted)]">Uses</span>
                            <span className="font-medium">{p?.name ?? "Item"}</span>
                            <input
                              type="number"
                              step="1"
                              min={0}
                              className="w-16 rounded border border-[var(--border)] px-1.5 py-0.5 text-center"
                              value={packs}
                              onChange={(e) => setMatPacks(m.uid, Number(e.target.value) || 0)}
                              title="Office can change this; it then stops following the line's quantity"
                            />
                            <span>{plural(unit, packs)}</span>
                            {cov > 0 && <span className="text-[var(--muted)]">({Math.round(m.qty * 100) / 100} at {cov} per {unit})</span>}
                            <span className="text-[var(--muted)]">· picking slip &amp; job cost only, not shown to the contractor</span>
                            {m.manual && (
                              <button onClick={() => resetMat(m.uid)} className="text-accent hover:underline" title="Go back to working it out from the line's quantity">
                                Changed by hand · reset
                              </button>
                            )}
                          </div>
                        );
                      })}
                    <input
                      className="mt-1.5 w-full rounded-lg border border-[var(--border)] px-2 py-1 text-xs"
                      value={l.note || ""}
                      onChange={(e) => updateLine(idx, { note: e.target.value })}
                      placeholder="Note: site instructions, access, etc."
                    />
                    </div>
                  </div>
                );
              })}
              {lineItems.length === 0 && (
                <div className="px-4 py-8 text-center text-[var(--muted)]">No task lines yet.</div>
              )}
            </div>
          );
        })()}

        <div className="mt-3 flex items-center justify-between rounded-xl border border-[var(--border)] bg-[#f2f0ec] p-3 text-sm">
          <span className="text-[var(--muted)]">
            {lineItems.length} task(s), {lineItems.filter((l) => l.completed).length} completed,{" "}
            {lineItems.filter((l) => l.paid).length} paid
          </span>
          <span className="font-semibold">Contractor total {fmtCurrency(contractorCost)}</span>
        </div>
      </div>
    </div>
  );
}
