"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import TabIcon from "@/lib/TabIcon";
import { useBadges } from "./useBadges";
import { CountBadge } from "./Sidebar";

export default function NavTabs({ links, badges: initialBadges = {} }: { links: { key: string; href: string; label: string }[]; badges?: Record<string, number> }) {
  const badges = useBadges(initialBadges);
  const pathname = usePathname();
  const [pending, setPending] = useState<string | null>(null);
  useEffect(() => setPending(null), [pathname]);

  return (
    <nav className="flex flex-wrap gap-1.5">
      {links.map((l) => {
        const target = pending ?? pathname;
        const active = target === l.href || !!target?.startsWith(l.href + "/");
        return (
          <Link
            key={l.href}
            href={l.href}
            onClick={() => setPending(l.href)}
            className={`flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-sm font-medium transition-colors ${
              active
                ? "border-accent bg-accent text-white"
                : "border-[var(--border)] text-[var(--muted)] hover:border-accent hover:text-[var(--text)]"
            }`}
          >
            <TabIcon tabKey={l.key} size={20} className="shrink-0" />
            {l.label}
            <CountBadge n={badges[l.key] || 0} label="waiting" />
          </Link>
        );
      })}
    </nav>
  );
}
