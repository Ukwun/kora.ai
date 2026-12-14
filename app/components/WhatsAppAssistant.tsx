"use client";

import { useEffect, useState } from "react";

type Connection = { id: string; phoneNumberId: string };

export default function WhatsAppAssistant({ canUse }: { canUse: boolean }) {
  const [connections, setConnections] = useState<Connection[]>([]);
  const [form, setForm] = useState({ connectionId: "", customerId: "", toPhone: "", customerMessage: "", goal: "" });
  const [draft, setDraft] = useState("");
  const [evidence, setEvidence] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!canUse) return;
    const timer = window.setTimeout(() => { void fetch("/api/integrations/whatsapp/connections", { cache: "no-store" }).then(async (response) => { if (response.ok) setConnections((await response.json()).data ?? []); }); }, 0);
    return () => window.clearTimeout(timer);
  }, [canUse]);

  async function prepare(event: React.FormEvent<HTMLFormElement>, queue: boolean) {
    event.preventDefault(); setBusy(true); setNotice(""); setDraft("");
    try {
      const response = await fetch("/api/integrations/whatsapp/assistant", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...form, action: queue ? "queue" : "draft" }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? "Kora could not prepare the message.");
      setDraft(result.data?.draft ?? result.data?.message?.body ?? ""); setEvidence(JSON.stringify(result.data?.evidence ?? {}, null, 2)); setNotice(result.message ?? "Draft prepared. Nothing was sent.");
    } catch (error) { setNotice(error instanceof Error ? error.message : "Kora could not prepare the message."); } finally { setBusy(false); }
  }

  if (!canUse) return null;
  return <section className="rounded-2xl border border-emerald-300/15 bg-emerald-500/[0.025] p-5 sm:p-6"><p className="text-xs uppercase tracking-[0.18em] text-emerald-200">Kora WhatsApp assistant</p><h2 className="mt-2 text-xl font-semibold">Study the context, prepare the reply</h2><p className="mt-1 max-w-3xl text-sm leading-6 text-slate-400">Kora uses authorized workspace records and the matched conversation to prepare a draft. It never sends a message without your approval.</p><form onSubmit={(event) => void prepare(event, false)} className="mt-5 grid gap-3 md:grid-cols-2"><select required className="rounded-lg border border-white/10 bg-black/20 px-3 py-2.5 text-sm" value={form.connectionId} onChange={(event) => setForm({ ...form, connectionId: event.target.value })}><option value="">Select WhatsApp connection</option>{connections.map((connection) => <option key={connection.id} value={connection.id}>{connection.phoneNumberId}</option>)}</select><input className="rounded-lg border border-white/10 bg-black/20 px-3 py-2.5 text-sm" placeholder="Contact phone number" required value={form.toPhone} onChange={(event) => setForm({ ...form, toPhone: event.target.value })} /><input className="rounded-lg border border-white/10 bg-black/20 px-3 py-2.5 text-sm" placeholder="Customer ID (optional)" value={form.customerId} onChange={(event) => setForm({ ...form, customerId: event.target.value })} /><input className="rounded-lg border border-white/10 bg-black/20 px-3 py-2.5 text-sm" placeholder="What should Kora help with?" required value={form.goal} onChange={(event) => setForm({ ...form, goal: event.target.value })} /><textarea className="min-h-24 rounded-lg border border-white/10 bg-black/20 px-3 py-2.5 text-sm md:col-span-2" placeholder="Paste the latest customer message, if it is not already stored" value={form.customerMessage} onChange={(event) => setForm({ ...form, customerMessage: event.target.value })} /><div className="flex flex-wrap gap-2 md:col-span-2"><button className="rounded-lg border border-emerald-300/30 px-4 py-2.5 text-sm text-emerald-100" disabled={busy}>{busy ? "Preparing…" : "Prepare draft"}</button><button type="button" className="rounded-lg bg-emerald-500 px-4 py-2.5 text-sm font-semibold text-black disabled:opacity-50" disabled={busy} onClick={(event) => { const formElement = event.currentTarget.form; if (formElement) void prepare({ preventDefault: () => undefined } as React.FormEvent<HTMLFormElement>, true); }}>Prepare and queue for approval</button></div></form>{notice && <p role="status" className="mt-4 rounded-lg border border-white/10 bg-black/20 px-3 py-2 text-sm text-emerald-100">{notice}</p>}{draft && <div className="mt-4 grid gap-4 md:grid-cols-2"><div className="rounded-xl border border-white/10 bg-black/20 p-4"><p className="text-xs uppercase tracking-wide text-slate-500">Draft</p><p className="mt-2 whitespace-pre-wrap text-sm leading-6 text-slate-200">{draft}</p></div><pre className="overflow-auto rounded-xl border border-white/10 bg-black/20 p-4 text-xs text-slate-500">{evidence}</pre></div>}</section>;
}
