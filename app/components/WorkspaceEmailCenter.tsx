"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";

type Recipient = {
  recipientId: string;
  name: string;
  email: string;
  audience: "customer" | "lead";
  marketingEmailOptIn: boolean;
};

const fieldClass = "mt-1 w-full rounded-xl border border-white/10 bg-[#0b0b14] px-3 py-2.5 text-sm text-white outline-none transition focus:border-violet-300/50";

export default function WorkspaceEmailCenter({ canManage }: { canManage: boolean }) {
  const [recipients, setRecipients] = useState<Recipient[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [emailConfigured, setEmailConfigured] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [evidenceFor, setEvidenceFor] = useState("");
  const [evidence, setEvidence] = useState("");

  async function load() {
    const response = await fetch("/api/email", { cache: "no-store" });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error ?? "Email contacts could not be loaded.");
    setRecipients(Array.isArray(result.data?.recipients) ? result.data.recipients : []);
    setEmailConfigured(result.data?.emailDeliveryConfigured === true);
  }

  useEffect(() => {
    if (!canManage) return;
    let active = true;
    const timer = window.setTimeout(() => {
      void load().catch((cause) => {
        if (active) setError(cause instanceof Error ? cause.message : "Email contacts could not be loaded.");
      }).finally(() => {
        if (active) setLoading(false);
      });
    }, 0);
    return () => { active = false; window.clearTimeout(timer); };
  }, [canManage]);

  const consentedRecipients = useMemo(() => recipients.filter((recipient) => recipient.marketingEmailOptIn), [recipients]);

  async function updateConsent(recipient: Recipient, optIn: boolean) {
    setBusy(true); setError(""); setNotice("");
    try {
      const response = await fetch("/api/email", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ recipientId: recipient.recipientId, marketingEmailOptIn: optIn, consentEvidence: optIn ? evidence : undefined }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? "Consent status could not be updated.");
      setRecipients((current) => current.map((entry) => entry.recipientId === recipient.recipientId ? { ...entry, marketingEmailOptIn: optIn } : entry));
      setSelectedIds((current) => optIn ? current : current.filter((id) => id !== recipient.recipientId));
      setEvidence(""); setEvidenceFor("");
      setNotice(optIn ? "Explicit marketing consent recorded." : "Marketing eligibility removed.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Consent status could not be updated.");
    } finally { setBusy(false); }
  }

  function toggleRecipient(recipientId: string) {
    setSelectedIds((current) => current.includes(recipientId)
      ? current.filter((id) => id !== recipientId)
      : current.length < 20 ? [...current, recipientId] : current);
  }

  async function sendCampaign(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true); setError(""); setNotice("");
    try {
      const response = await fetch("/api/email", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ recipientIds: selectedIds, subject, body, confirmed: true }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? "Marketing email could not be sent.");
      setNotice(result.message ?? `Email sent to ${result.sent} opted-in recipients.`);
      setSubject(""); setBody(""); setSelectedIds([]);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Marketing email could not be sent.");
    } finally { setBusy(false); }
  }

  return <section className="rounded-2xl border border-white/10 bg-white/[0.025] p-5 sm:p-6">
    <div><p className="text-xs uppercase tracking-[0.18em] text-violet-300">Email center</p><h2 className="mt-2 text-xl font-semibold">Reach opted-in customers and leads</h2><p className="mt-1 text-sm leading-6 text-slate-400">Only contacts with documented, explicit marketing consent can be selected. Every email includes an unsubscribe link; service notifications remain separate.</p></div>
    {!emailConfigured && <p role="status" className="mt-4 rounded-lg border border-amber-300/20 bg-amber-500/[0.06] px-3 py-2 text-xs text-amber-100">Email delivery is not configured in this deployment.</p>}
    {error && <p role="alert" className="mt-4 rounded-lg border border-rose-300/20 bg-rose-500/[0.06] px-3 py-2 text-sm text-rose-100">{error}</p>}
    {notice && <p role="status" className="mt-4 rounded-lg border border-emerald-300/20 bg-emerald-500/[0.06] px-3 py-2 text-sm text-emerald-100">{notice}</p>}
    {canManage && <div className="mt-5 grid gap-5 lg:grid-cols-[1fr_0.9fr]">
      <div><div className="flex items-center justify-between gap-3"><h3 className="font-medium">Contact consent</h3><span className="text-xs text-slate-500">{consentedRecipients.length} opted in</span></div>
        {loading ? <p className="mt-3 text-sm text-slate-500">Loading contacts…</p> : recipients.length ? <ul className="mt-3 max-h-80 space-y-2 overflow-auto">{recipients.map((recipient) => <li key={recipient.recipientId} className="rounded-lg border border-white/10 px-3 py-3">
          <div className="flex items-start gap-3"><input type="checkbox" checked={selectedIds.includes(recipient.recipientId)} disabled={!recipient.marketingEmailOptIn || busy || (selectedIds.length >= 20 && !selectedIds.includes(recipient.recipientId))} onChange={() => toggleRecipient(recipient.recipientId)} aria-label={`Select ${recipient.name} for marketing email`} className="mt-1 accent-violet-400" /><div className="min-w-0 flex-1"><p className="truncate text-sm font-medium">{recipient.name}</p><p className="truncate text-xs text-slate-500">{recipient.email} · {recipient.audience === "lead" ? "Delivered lead" : "Customer"}</p><p className={`mt-1 text-xs ${recipient.marketingEmailOptIn ? "text-emerald-200" : "text-slate-500"}`}>{recipient.marketingEmailOptIn ? "Explicit consent recorded" : "Not opted in"}</p>
            {recipient.marketingEmailOptIn ? <button type="button" disabled={busy} onClick={() => void updateConsent(recipient, false)} className="mt-2 text-xs text-amber-200 underline disabled:opacity-50">Remove marketing eligibility</button> : <details className="mt-2"><summary className="cursor-pointer text-xs text-violet-200">Record existing consent</summary><div className="mt-2 space-y-2"><textarea value={evidenceFor === recipient.recipientId ? evidence : ""} onChange={(event) => { setEvidenceFor(recipient.recipientId); setEvidence(event.target.value); }} minLength={10} maxLength={500} placeholder="Where and when did they explicitly opt in?" className="min-h-16 w-full rounded-lg border border-white/10 bg-[#0b0b14] px-3 py-2 text-xs" /><button type="button" disabled={busy || evidenceFor !== recipient.recipientId || evidence.trim().length < 10} onClick={() => void updateConsent(recipient, true)} className="rounded-lg border border-violet-300/30 px-3 py-1.5 text-xs text-violet-100 disabled:opacity-50">Save opt-in evidence</button></div></details>}
          </div></div>
        </li>)}</ul> : <p className="mt-3 rounded-lg border border-dashed border-white/10 p-4 text-sm text-slate-500">Add customer email addresses or deliver verified leads to start recording opt-in choices.</p>}
      </div>
      <form onSubmit={(event) => void sendCampaign(event)} className="space-y-3 rounded-xl border border-white/10 bg-black/20 p-4">
        <div><h3 className="font-medium">Compose a marketing email</h3><p className="mt-1 text-xs text-slate-500">Send to up to 20 selected contacts with active consent.</p></div>
        <label className="block text-xs text-slate-300">Subject<input required maxLength={200} value={subject} onChange={(event) => setSubject(event.target.value)} className={fieldClass} /></label>
        <label className="block text-xs text-slate-300">Message<textarea required minLength={1} maxLength={5000} rows={7} value={body} onChange={(event) => setBody(event.target.value)} className={fieldClass} /></label>
        <label className="flex items-start gap-2 text-xs leading-5 text-slate-400"><input type="checkbox" required className="mt-1 accent-violet-400" /><span>I confirm each selected contact opted in to marketing emails from this workspace. The message is not a service notice.</span></label>
        <button type="submit" disabled={busy || !emailConfigured || selectedIds.length === 0} className="rounded-xl border border-violet-300/30 bg-violet-500/10 px-4 py-2.5 text-sm font-medium text-violet-100 disabled:opacity-50">{busy ? "Sending…" : `Send to ${selectedIds.length} selected`}</button>
      </form>
    </div>}
  </section>;
}
