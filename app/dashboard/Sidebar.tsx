"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import TabIcon from "@/lib/TabIcon";
import { useBadges } from "./useBadges";
import { GROUP_ACCENTS, GROUP_ACCENT_TEXT } from "@/lib/tabs";

type NavLink = { key: string; href: string; label: string; group: string };

/** Small red count, like unread email. */
export function CountBadge({ n, label }: { n: number; label: string }) {
  if (!n) return null;
  return (
    <span
      aria-label={`${n} ${label}`}
      className="ml-auto shrink-0 rounded-full bg-[#dc2626] px-1.5 py-px text-[11px] font-bold leading-4 text-white"
    >
      {n > 99 ? "99+" : n}
    </span>
  );
}

export default function Sidebar({ links, badges: initialBadges = {} }: { links: NavLink[]; badges?: Record<string, number> }) {
  const badges = useBadges(initialBadges);
  const pathname = usePathname();
  // Highlight the tab the moment it's tapped, before the new page has finished loading.
  const [pending, setPending] = useState<string | null>(null);
  useEffect(() => setPending(null), [pathname]);

  const groups: string[] = [];
  for (const l of links) {
    if (!groups.includes(l.group)) groups.push(l.group);
  }

  return (
    <nav className="hidden w-48 shrink-0 border-r border-[var(--border)] bg-[#f2f0ec] px-3 py-6 sm:block print:hidden">
      <div className="mb-6 px-2.5">
        <Image src="/logo.png" alt="Better Batt Insulation" width={140} height={70} className="logo-on-light h-8 w-auto" />
      </div>
      {groups.map((g) => {
        const accent = GROUP_ACCENTS[g] ?? "#2563eb";
        const accentText = GROUP_ACCENT_TEXT[g] ?? "#ffffff";
        const groupCount = links.filter((l) => l.group === g).reduce((a, l) => a + (badges[l.key] || 0), 0);
        return (
          <div key={g} className="mb-5">
            <div className="mb-1.5 flex items-center gap-1.5 px-2.5 text-[11px] font-semibold uppercase tracking-wide text-[var(--muted)]">
              <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: accent }} />
              {g}
              <CountBadge n={groupCount} label="to action" />
            </div>
            <div className="flex flex-col gap-0.5">
              {links
                .filter((l) => l.group === g)
                .map((l) => {
                  const target = pending ?? pathname;
                  const active = target === l.href || !!target?.startsWith(l.href + "/");
                  return (
                    <Link
                      key={l.href}
                      href={l.href}
                      onClick={() => setPending(l.href)}
                      style={active ? { backgroundColor: accent, color: accentText } : undefined}
                      className={`flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-sm font-medium transition-colors ${
                        active ? "" : "text-[var(--muted)] hover:bg-white hover:text-[var(--text)]"
                      }`}
                    >
                      <TabIcon tabKey={l.key} size={22} className="shrink-0" />
                      <span className="min-w-0">{l.label}</span>
                      <CountBadge n={badges[l.key] || 0} label="waiting" />
                    </Link>
                  );
                })}
            </div>
          </div>
        );
      })}
    </nav>
  );
}
