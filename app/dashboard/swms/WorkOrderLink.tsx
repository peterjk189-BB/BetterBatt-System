"use client";

import { useMemo, useState } from "react";

export type WorkOrderOption = {
  id: string;
  wo_number: string;
  project_id: string | null;
  projects: { address: string | null; suburb: string | null; customers: { name: string } | null } | null;
  subcontractors: { name: string } | null;
};

/** Office/admin: link (or unlink) this SWMS to a work order. */
export default function WorkOrderLink({
  options,
  linkedId,
  linkedNumber,
  onLink,
  onUnlink,
}: {
  options: WorkOrderOption[];
  linkedId: string;
  linkedNumber: string | null;
  onLink: (wo: WorkOrderOption) => void;
  onUnlink: () => void;
}) {
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState(false);

  const linked = options.find((o) => o.id === linkedId) || null;

  const matches = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = q
      ? options.filter((w) =>
          [w.wo_number, w.projects?.address, w.projects?.suburb, w.projects?.customers?.name, w.subcontractors?.name]
            .filter(Boolean)
            .some((s) => String(s).toLowerCase().includes(q))
        )
      : options;
    return list.slice(0, 12);
  }, [options, search]);

  if (linkedId) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border)] bg-[#fafaf8] px-3 py-2.5 text-sm">
        <div className="min-w-0">
          <span className="font-mono font-semibold">WO {linked?.wo_number || linkedNumber || "—"}</span>
          {linked && (
            <span className="ml-2 text-[var(--muted)]">
              {[linked.projects?.address, linked.projects?.customers?.name, linked.subcontractors?.name].filter(Boolean).join(" · ")}
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={() => {
            if (confirm("Unlink this SWMS from the work order?")) onUnlink();
          }}
          className="text-sm text-[var(--muted)] hover:underline"
        >
          Unlink
        </button>
      </div>
    );
  }

  return (
    <div className="relative">
      <input
        value={search}
        onChange={(e) => {
          setSearch(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        placeholder="Not linked — search work order, address, builder, subcontractor…"
        className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2.5 text-base focus:border-[var(--brand-gold-dark)] focus:outline-none sm:text-sm"
      />
      {open && (
        <div className="absolute z-20 mt-1 max-h-80 w-full overflow-y-auto rounded-lg border border-[var(--border)] bg-[var(--surface)] shadow-lg">
          {matches.map((w) => (
            <button
              key={w.id}
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                onLink(w);
                setSearch("");
                setOpen(false);
              }}
              className="block w-full px-3 py-2 text-left text-sm hover:bg-[#fafaf8]"
            >
              <div>
                <span className="font-mono font-semibold">{w.wo_number}</span>
                <span className="ml-2">{w.projects?.address || "—"}</span>
                {w.projects?.suburb && <span className="text-[var(--muted)]">, {w.projects.suburb}</span>}
              </div>
              <div className="text-xs text-[var(--muted)]">
                {[w.projects?.customers?.name, w.subcontractors?.name].filter(Boolean).join(" · ") || "—"}
              </div>
            </button>
          ))}
          {matches.length === 0 && <p className="px-3 py-3 text-sm text-[var(--muted)]">No work orders match.</p>}
        </div>
      )}
    </div>
  );
}
