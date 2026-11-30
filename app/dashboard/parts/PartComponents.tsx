"use client";

import { useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { logAudit } from "@/lib/audit";
import PartPicker from "../PartPicker";

type P = { id: string; name: string; coverage_m2: number; pack_unit?: string | null; is_stock_item: boolean; archived: boolean };
type Row = { id: string; component_part_id: string; qty_per_unit: number };

/**
 * Bill of materials for one product (migration 0110): the stock items it uses.
 * Saved straight away (not with the item's Save button). On work orders each component shows
 * under the task line and goes onto the picking slip, purchase order and job costing.
 */
export default function PartComponents({ partId, partName, parts }: { partId: string; partName: string; parts: P[] }) {
  const supabase = createClient();
  const [rows, setRows] = useState<Row[]>([]);
  const [ready, setReady] = useState<"loading" | "ok" | "missing">("loading");
  const [adding, setAdding] = useState<string | null>(null);
  const [addQty, setAddQty] = useState("1");
  const [busy, setBusy] = useState(false);
  const byId = Object.fromEntries(parts.map((p) => [p.id, p]));

  useEffect(() => {
    let alive = true;
    (async () => {
      const { data, error } = await supabase.from("part_components").select("id, component_part_id, qty_per_unit").eq("part_id", partId);
      if (!alive) return;
      if (error) return setReady("missing");
      setRows(((data ?? []) as any[]).map((r) => ({ ...r, qty_per_unit: Number(r.qty_per_unit) || 0 })));
      setReady("ok");
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [partId]);

  async function add() {
    if (!adding) return;
    setBusy(true);
    const { data, error } = await supabase
      .from("part_components")
      .insert({ part_id: partId, component_part_id: adding, qty_per_unit: Number(addQty) || 0 })
      .select("id, component_part_id, qty_per_unit")
      .single();
    setBusy(false);
    if (error) return alert(/duplicate|unique/i.test(error.message) ? "That item is already listed." : error.message);
    setRows((r) => [...r, { ...(data as any), qty_per_unit: Number((data as any).qty_per_unit) || 0 }]);
    logAudit(supabase, { eventType: "update", entityType: "part", entityId: partId, entityLabel: partName, details: `Bill of materials: added ${byId[adding]?.name ?? "item"}` });
    setAdding(null);
    setAddQty("1");
  }

  async function setQty(row: Row, v: number) {
    if (v === row.qty_per_unit) return;
    const { error } = await supabase.from("part_components").update({ qty_per_unit: v }).eq("id", row.id);
    if (error) return alert(error.message);
    setRows((rs) => rs.map((r) => (r.id === row.id ? { ...r, qty_per_unit: v } : r)));
  }

  async function remove(row: Row) {
    const { error } = await supabase.from("part_components").delete().eq("id", row.id);
    if (error) return alert(error.message);
    setRows((rs) => rs.filter((r) => r.id !== row.id));
    logAudit(supabase, { eventType: "update", entityType: "part", entityId: partId, entityLabel: partName, details: `Bill of materials: removed ${byId[row.component_part_id]?.name ?? "item"}` });
  }

  const choices = parts.filter((p) => p.id !== partId && !p.archived && p.is_stock_item && !rows.some((r) => r.component_part_id === p.id));

  return (
    <div className="space-y-2">
      <p className="text-xs font-medium uppercase text-[var(--muted)]">Uses (bill of materials)</p>
      {ready === "missing" ? (
        <p className="text-xs text-[var(--muted)]">Run migration 0110 in Supabase to turn this on.</p>
      ) : ready === "loading" ? (
        <p className="text-xs text-[var(--muted)]">Loading…</p>
      ) : (
        <>
          <p className="text-xs text-[var(--muted)]">
            Stock items this product uses up, per 1 unit of this product&apos;s quantity. The amount is in the item&apos;s own coverage unit.
            E.g. Taping of doors and windows (qty = number of openings) uses 5 LM of high tack tape per opening; with the tape&apos;s Coverage set to 30 (LM per roll), 15 openings = 75 LM = 3 rolls.
            They show under the line on work orders and go onto the picking slip, purchase order and job costing. Saved straight away.
          </p>
          {rows.map((r) => {
            const c = byId[r.component_part_id];
            return (
              <div key={r.id} className="flex flex-wrap items-center gap-2 rounded-lg border border-[var(--border)] px-3 py-2 text-sm">
                <span className="min-w-0 flex-1 font-medium">{c?.name ?? "(item no longer in Inventory)"}</span>
                <input
                  type="number"
                  step="0.01"
                  className="w-20 rounded-lg border border-[var(--border)] px-2 py-1 text-center"
                  defaultValue={r.qty_per_unit}
                  onBlur={(e) => setQty(r, Number(e.target.value) || 0)}
                />
                <span className="text-xs text-[var(--muted)]">
                  per unit{c?.coverage_m2 ? ` (${c.coverage_m2} per ${c.pack_unit || "pack"})` : ""}
                </span>
                <button onClick={() => remove(r)} className="text-xs text-[var(--muted)] hover:underline">
                  Remove
                </button>
              </div>
            );
          })}
          <div className="flex flex-wrap items-center gap-2">
            <div className="min-w-[220px] flex-1">
              <PartPicker parts={choices} value={adding} onChange={setAdding} placeholder="Add a stock item it uses..." />
            </div>
            <input
              type="number"
              step="0.01"
              className="w-20 rounded-lg border border-[var(--border)] px-2 py-1.5 text-center text-sm"
              value={addQty}
              onChange={(e) => setAddQty(e.target.value)}
              title="Qty per unit"
            />
            <button onClick={add} disabled={!adding || busy} className="rounded-lg bg-accent px-3 py-1.5 text-sm font-medium text-white disabled:opacity-60">
              Add
            </button>
          </div>
        </>
      )}
    </div>
  );
}
