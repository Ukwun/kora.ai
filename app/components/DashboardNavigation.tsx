"use client";

import { useState } from "react";

const boards = [
  ["briefing", "⌁", "Daily briefing"],
  ["growth", "↗", "Growth & connections"],
  ["notifications", "◉", "Notifications"],
  ["email", "✉", "Email center"],
  ["leads", "◎", "Lead service"],
  ["whatsapp", "◌", "WhatsApp"],
  ["memory", "◇", "Business memory"],
  ["operations", "▦", "Operations"],
  ["team", "♙", "Team"],
  ["chat", "☷", "Workspace chat"],
  ["network", "♧", "Owner network"],
  ["reports", "▥", "Reports"],
  ["tasks", "✓", "Tasks"],
  ["invoices", "₦", "Invoices"],
  ["customers", "♧", "Customers"],
] as const;

export default function DashboardNavigation() {
  const [expanded, setExpanded] = useState(false);

  function goTo(id: string) {
    document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  return <aside className={`fixed left-3 top-24 z-40 transition-all duration-200 max-lg:bottom-3 max-lg:left-3 max-lg:right-3 max-lg:top-auto max-lg:w-auto lg:block ${expanded ? "w-56" : "w-14"}`} aria-label="Dashboard boards">
    <div className="overflow-hidden rounded-2xl border border-white/10 bg-[#101019]/95 p-2 shadow-2xl shadow-black/30 backdrop-blur-xl">
      <button type="button" onClick={() => setExpanded((value) => !value)} aria-expanded={expanded} aria-label={expanded ? "Collapse dashboard navigation" : "Expand dashboard navigation"} className="flex h-10 w-full items-center gap-3 rounded-xl px-3 text-left text-slate-300 transition hover:bg-violet-500/15 hover:text-white">
        <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-violet-500/20 text-sm text-violet-200">{expanded ? "‹" : "☰"}</span>
        {expanded && <span className="text-xs font-semibold uppercase tracking-[0.14em]">Dashboard boards</span>}
      </button>
      <nav className="mt-2 space-y-1 border-t border-white/10 pt-2 max-lg:flex max-lg:overflow-x-auto max-lg:border-t-0 max-lg:pt-0">
        {boards.map(([id, icon, label]) => <button key={id} type="button" onClick={() => goTo(id)} title={label} aria-label={label} className={`flex h-10 w-full items-center gap-3 rounded-xl px-3 text-left text-slate-400 transition hover:bg-violet-500/15 hover:text-violet-100 max-lg:min-w-10 max-lg:justify-center ${expanded ? "" : "justify-center"}`}>
          <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg border border-white/10 bg-white/[0.03] text-sm">{icon}</span>
          {expanded && <span className="truncate text-sm">{label}</span>}
        </button>)}
      </nav>
    </div>
  </aside>;
}
