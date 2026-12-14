"use client";

import { useEffect, useState, type FormEvent } from "react";

type QueueRecord = { id: string; entityType: string; title: string; summary: string; status: string; data: Record<string, unknown> & { packageLabel?: string; requestedVolume?: number; priceNGN?: number; fulfillmentStatus?: string; targeting?: { country?: string; region?: string; jobTitles?: string[] }; leadRequestId?: string; orderId?: string }; createdAt: string };

export default function LeadFulfillmentAdmin() {
  const [records, setRecords] = useState<QueueRecord[]>([]);
  const [forbidden, setForbidden] = useState(false);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  async function load() {
    const response = await fetch("/api/lead-service/fulfillment", { cache: "no-store" });
    if (response.status === 403) { setForbidden(true); return; }
    const result = await response.json();
    if (!response.ok) throw new Error(result.error ?? "Could not load the lead fulfillment queue.");
    setRecords(result.data ?? []);
  }
  useEffect(() => {
    let active = true;
    const refresh = () => { void load().catch((error: unknown) => { if (active) setNotice(error instanceof Error ? error.message : "Could not refresh the lead queue."); }); };
    const timer = window.setTimeout(refresh, 0);
    const interval = window.setInterval(refresh, 30_000);
    window.addEventListener("kora:realtime-update", refresh);
    return () => { active = false; window.clearTimeout(timer); window.clearInterval(interval); window.removeEventListener("kora:realtime-update", refresh); };
  }, []);

  async function update(id: string, action: { deliveryStatus: "sent" | "rejected" | "replaced" } | { reviewDecision: "approve_brief" | "custom_quote" | "unavailable"; note?: string }) {
    setBusy(true);
    setNotice("");
    try {
    const response = await fetch("/api/lead-service/fulfillment", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, ...action }) });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error ?? "Could not update lead status.");
    setNotice("reviewDecision" in action ? "Package review updated." : "Lead fulfilment status updated.");
    await load();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Could not update lead status.");
    } finally {
      setBusy(false);
    }
  }

  async function addLead(event: FormEvent<HTMLFormElement>, orderId: string) {
    event.preventDefault();
    setBusy(true);
    setNotice("");
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    const value = (name: string) => String(form.get(name) ?? "").trim();
    const timestamp = (name: string) => {
      const localValue = value(name);
      return localValue ? new Date(localValue).toISOString() : "";
    };
    const lead = {
      name: value("name"),
      company: value("company") || undefined,
      jobTitle: value("jobTitle"),
      email: value("email"),
      phone: value("phone") || undefined,
      country: value("country"),
      region: value("region") || undefined,
      industry: value("industry") || undefined,
      companySize: value("companySize") || "any",
      age: value("age") ? Number(value("age")) : undefined,
      professionalInterests: value("professionalInterests").split(",").map((item) => item.trim()).filter(Boolean),
      sourceUrl: value("sourceUrl"),
      sourceEvidence: value("sourceEvidence"),
      consentStatus: "explicit",
      consentAt: timestamp("consentAt"),
      consentEvidenceUrl: value("consentEvidenceUrl"),
      consentEvidence: value("consentEvidence"),
      marketingEmailOptIn: form.get("marketingEmailOptIn") === "on",
      marketingConsentEvidence: value("marketingConsentEvidence") || undefined,
      optOutMethod: value("optOutMethod"),
      emailVerified: form.get("emailVerified") === "on",
      companyRoleVerified: form.get("companyRoleVerified") === "on",
      qualityScore: Number(value("qualityScore")),
      verifiedAt: timestamp("verifiedAt"),
      replacementEligible: form.get("replacementEligible") === "on",
      replacesLeadId: value("replacesLeadId") || undefined,
    };
    try {
      const response = await fetch("/api/lead-service/fulfillment", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderId, lead }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? "The verified lead could not be added.");
      formElement.reset();
      setNotice("Verified lead added to the delivery queue.");
      await load();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "The verified lead could not be added.");
    } finally {
      setBusy(false);
    }
  }

  if (forbidden || !records.length) return null;
  const packageRequests = records.filter((record) => record.entityType === "lead_request");
  const orders = records.filter((record) => record.entityType === "lead_order");
  const legacySubscriptions = records.filter((record) => record.entityType === "lead_subscription" && record.status === "active");
  const leads = records.filter((record) => record.entityType === "lead_delivery");
  return <section className="rounded-2xl border border-amber-300/20 bg-amber-300/[0.04] p-5 sm:p-6"><div className="flex flex-wrap items-start justify-between gap-3"><div><p className="text-xs uppercase tracking-[0.18em] text-amber-200">Admin fulfilment</p><h2 className="mt-2 text-xl font-semibold">Lead service operations</h2><p className="mt-1 text-sm leading-6 text-slate-400">Paid orders are fulfilled with current contact checks, source evidence, explicit consent records, and a working opt-out method.</p></div>{notice && <p role="status" className="text-sm text-emerald-200">{notice}</p>}</div>
    {packageRequests.length > 0 && <div className="mt-5"><h3 className="text-sm font-medium text-slate-200">Package availability reviews</h3><div className="mt-3 space-y-3">{packageRequests.map((item) => <article key={item.id} className="rounded-xl border border-white/10 bg-black/20 p-4"><p className="font-medium">{String(item.data.packageLabel ?? item.title)}</p><p className="mt-1 text-sm text-slate-400">{String(item.data.requestedVolume ?? "Custom")} prospects · ₦{Number(item.data.priceNGN ?? 0).toLocaleString("en-NG")} / month · {String(item.data.targeting?.country ?? "Target country not recorded")}</p><p className="mt-2 text-xs text-amber-200">{item.data.fulfillmentStatus === "brief_approved" ? "Brief and availability approved · awaiting checkout" : item.data.fulfillmentStatus === "custom_quote_required" ? "Custom quote required" : item.data.fulfillmentStatus === "unavailable" ? "Not available" : "Review pending"}</p>{item.data.fulfillmentStatus === "availability_review_required" && <div className="mt-3 flex flex-wrap gap-2"><button type="button" disabled={busy} onClick={() => void update(item.id, { reviewDecision: "approve_brief" })} className="rounded-lg bg-violet-500 px-3 py-2 text-xs font-semibold disabled:opacity-50">Approve brief &amp; availability</button><button type="button" disabled={busy} onClick={() => void update(item.id, { reviewDecision: "custom_quote", note: "The requested market or decision-maker profile needs a custom quote." })} className="rounded-lg border border-violet-300/30 px-3 py-2 text-xs text-violet-100 disabled:opacity-50">Request custom quote</button><button type="button" disabled={busy} onClick={() => void update(item.id, { reviewDecision: "unavailable", note: "The requested package is not currently available." })} className="rounded-lg border border-white/10 px-3 py-2 text-xs text-slate-300 disabled:opacity-50">Mark unavailable</button></div>}</article>)}</div></div>}
    {orders.filter((order) => order.status === "paid").length > 0 && <div className="mt-5"><h3 className="text-sm font-medium text-slate-200">Paid orders and lead sourcing</h3><div className="mt-3 space-y-3">{orders.filter((order) => order.status === "paid").map((order) => {
      const orderLeads = leads.filter((lead) => lead.data.orderId === order.id);
      const delivered = orderLeads.filter((lead) => lead.status === "sent").length;
      const volume = Number(order.data.requestedVolume ?? 0);
      return <article key={order.id} className="rounded-xl border border-white/10 bg-black/20 p-4"><div className="flex flex-wrap items-start justify-between gap-3"><div><p className="font-medium">{String(order.data.packageLabel ?? order.title)}</p><p className="mt-1 text-sm text-slate-400">₦{Number(order.data.priceNGN ?? 0).toLocaleString("en-NG")} · {delivered}/{volume} delivered</p><p className="mt-1 text-xs text-emerald-200">Payment verified · source and consent evidence remain restricted to fulfillment staff</p></div><span className="rounded-full border border-emerald-300/20 px-2.5 py-1 text-xs text-emerald-100">Paid</span></div>
        {orderLeads.filter((lead) => lead.status === "replaced").length > 0 && <p className="mt-3 text-xs text-amber-200">Replacement needed for: {orderLeads.filter((lead) => lead.status === "replaced").map((lead) => lead.title).join(", ")}</p>}
        <details className="mt-4"><summary className="cursor-pointer text-sm font-medium text-violet-100">Add a researched and verified lead</summary><form onSubmit={(event) => void addLead(event, order.id)} className="mt-4 grid gap-3 sm:grid-cols-2">
          <label className="text-xs text-slate-300">Contact name<input name="name" required minLength={2} maxLength={160} className="mt-1 w-full rounded-lg border border-white/10 bg-[#0b0b14] px-3 py-2 text-sm" /></label>
          <label className="text-xs text-slate-300">Company<input name="company" required minLength={2} maxLength={160} className="mt-1 w-full rounded-lg border border-white/10 bg-[#0b0b14] px-3 py-2 text-sm" /></label>
          <label className="text-xs text-slate-300">Professional job title<input name="jobTitle" required minLength={2} maxLength={120} className="mt-1 w-full rounded-lg border border-white/10 bg-[#0b0b14] px-3 py-2 text-sm" /></label>
          <label className="text-xs text-slate-300">Verified work email<input name="email" type="email" required maxLength={254} className="mt-1 w-full rounded-lg border border-white/10 bg-[#0b0b14] px-3 py-2 text-sm" /></label>
          <label className="text-xs text-slate-300">Phone<input name="phone" type="tel" maxLength={40} className="mt-1 w-full rounded-lg border border-white/10 bg-[#0b0b14] px-3 py-2 text-sm" /></label>
          <label className="text-xs text-slate-300">Country<input name="country" required maxLength={80} defaultValue={String(order.data.targeting?.country ?? "")} className="mt-1 w-full rounded-lg border border-white/10 bg-[#0b0b14] px-3 py-2 text-sm" /></label>
          <label className="text-xs text-slate-300">Region<input name="region" maxLength={100} defaultValue={String(order.data.targeting?.region ?? "")} className="mt-1 w-full rounded-lg border border-white/10 bg-[#0b0b14] px-3 py-2 text-sm" /></label>
          <label className="text-xs text-slate-300">Industry<input name="industry" maxLength={100} className="mt-1 w-full rounded-lg border border-white/10 bg-[#0b0b14] px-3 py-2 text-sm" /></label>
          <label className="text-xs text-slate-300">Professional interests (comma-separated)<input name="professionalInterests" maxLength={500} className="mt-1 w-full rounded-lg border border-white/10 bg-[#0b0b14] px-3 py-2 text-sm" /></label>
          <label className="text-xs text-slate-300">Age, only when requested<input name="age" type="number" min="18" max="100" className="mt-1 w-full rounded-lg border border-white/10 bg-[#0b0b14] px-3 py-2 text-sm" /></label>
          <label className="text-xs text-slate-300">Company size<select name="companySize" defaultValue="any" className="mt-1 w-full rounded-lg border border-white/10 bg-[#0b0b14] px-3 py-2 text-sm"><option value="any">Any size</option><option value="1-10">1–10</option><option value="11-50">11–50</option><option value="51-200">51–200</option><option value="201+">201+</option></select></label>
          <label className="text-xs text-slate-300">Source evidence URL (internal)<input name="sourceUrl" type="url" required pattern="https://.*" className="mt-1 w-full rounded-lg border border-white/10 bg-[#0b0b14] px-3 py-2 text-sm" /></label>
          <label className="text-xs text-slate-300">Source and current-role verification notes<textarea name="sourceEvidence" required minLength={10} maxLength={1000} className="mt-1 w-full rounded-lg border border-white/10 bg-[#0b0b14] px-3 py-2 text-sm" /></label>
          <label className="text-xs text-slate-300">Explicit consent evidence URL (internal)<input name="consentEvidenceUrl" type="url" required pattern="https://.*" className="mt-1 w-full rounded-lg border border-white/10 bg-[#0b0b14] px-3 py-2 text-sm" /></label>
          <label className="text-xs text-slate-300">Consent proof and purpose<textarea name="consentEvidence" required minLength={10} maxLength={1000} className="mt-1 w-full rounded-lg border border-white/10 bg-[#0b0b14] px-3 py-2 text-sm" /></label>
          <label className="text-xs text-slate-300">Consent recorded at<input name="consentAt" type="datetime-local" required className="mt-1 w-full rounded-lg border border-white/10 bg-[#0b0b14] px-3 py-2 text-sm" /></label>
          <label className="text-xs text-slate-300">Contact verified at<input name="verifiedAt" type="datetime-local" required className="mt-1 w-full rounded-lg border border-white/10 bg-[#0b0b14] px-3 py-2 text-sm" /></label>
          <label className="text-xs text-slate-300">Opt-out method<input name="optOutMethod" required minLength={3} maxLength={240} placeholder="How the contact can withdraw consent" className="mt-1 w-full rounded-lg border border-white/10 bg-[#0b0b14] px-3 py-2 text-sm" /></label>
          <label className="flex items-start gap-2 text-xs text-slate-300"><input name="marketingEmailOptIn" type="checkbox" className="mt-0.5 accent-violet-400" />This contact separately opted in to marketing emails from this workspace.</label>
          <label className="text-xs text-slate-300">Marketing opt-in evidence (required if checked)<textarea name="marketingConsentEvidence" maxLength={500} className="mt-1 w-full rounded-lg border border-white/10 bg-[#0b0b14] px-3 py-2 text-sm" /></label>
          <label className="text-xs text-slate-300">Quality score<select name="qualityScore" defaultValue="5" className="mt-1 w-full rounded-lg border border-white/10 bg-[#0b0b14] px-3 py-2 text-sm"><option value="3">3/5</option><option value="4">4/5</option><option value="5">5/5</option></select></label>
          <label className="flex items-start gap-2 text-xs text-slate-300"><input name="emailVerified" type="checkbox" required className="mt-0.5 accent-violet-400" />I verified the work email is reachable.</label>
          <label className="flex items-start gap-2 text-xs text-slate-300"><input name="companyRoleVerified" type="checkbox" required className="mt-0.5 accent-violet-400" />I verified company and role against the source.</label>
          <label className="flex items-start gap-2 text-xs text-slate-300"><input name="replacementEligible" type="checkbox" defaultChecked className="mt-0.5 accent-violet-400" />Eligible for replacement under the regional policy.</label>
          <label className="text-xs text-slate-300 sm:col-span-2">Replacing an earlier lead<select name="replacesLeadId" defaultValue="" className="mt-1 w-full rounded-lg border border-white/10 bg-[#0b0b14] px-3 py-2 text-sm"><option value="">New package slot</option>{orderLeads.filter((lead) => lead.status === "replaced").map((lead) => <option key={lead.id} value={lead.id}>{lead.title}</option>)}</select></label>
          <button type="submit" disabled={busy} className="rounded-lg bg-violet-500 px-3 py-2.5 text-sm font-semibold disabled:opacity-50 sm:col-span-2">{busy ? "Validating evidence…" : "Add verified lead to fulfillment"}</button>
        </form></details>
      </article>;
    })}</div></div>}
    {leads.length > 0 && <div className="mt-5 space-y-3">{leads.map((lead) => <article key={lead.id} className="rounded-xl border border-white/10 bg-black/20 p-4"><div className="flex flex-col justify-between gap-3 md:flex-row md:items-start"><div><p className="font-medium">{lead.title}</p><p className="mt-1 text-sm text-slate-400">{lead.summary}</p><p className="mt-2 text-xs text-slate-500">Source: {String(lead.data.verificationMethod)} · Consent: {String(lead.data.consentStatus)} · Quality: {String(lead.data.qualityScore)}/5 · Opt out: {String(lead.data.optOutMethod)}</p><details className="mt-3 text-xs text-slate-400"><summary className="cursor-pointer">Review private contact and consent evidence</summary><div className="mt-2 space-y-1.5 rounded-lg border border-white/5 bg-black/20 p-3"><p>Contact: {String(lead.data.email)} · {String(lead.data.jobTitle)} · {String(lead.data.company)}</p><p>Country/region: {String(lead.data.country)}{lead.data.region ? ` · ${String(lead.data.region)}` : ""} · Verified: {String(lead.data.verifiedAt)}</p><p>Consent recorded: {String(lead.data.consentAt)} · Opt-out: {String(lead.data.optOutMethod)}</p><a href={String(lead.data.sourceUrl)} target="_blank" rel="noreferrer" className="text-violet-200 underline">Source evidence</a><p>{String(lead.data.sourceEvidence)}</p><a href={String(lead.data.consentEvidenceUrl)} target="_blank" rel="noreferrer" className="text-violet-200 underline">Consent evidence</a><p>{String(lead.data.consentEvidence)}</p></div></details></div><div className="flex flex-wrap gap-2"><span className="rounded-full border border-white/10 px-2.5 py-1 text-xs text-slate-300">{lead.status}</span>{lead.status === "queued" && <button type="button" disabled={busy} onClick={() => void update(lead.id, { deliveryStatus: "sent" })} className="rounded-lg bg-violet-500 px-3 py-2 text-xs font-semibold disabled:opacity-50">Mark delivered</button>}{lead.status === "sent" && <button type="button" disabled={busy} onClick={() => void update(lead.id, { deliveryStatus: "replaced" })} className="rounded-lg border border-amber-300/30 px-3 py-2 text-xs text-amber-100 disabled:opacity-50">Mark replacement needed</button>}</div></div></article>)}</div>}
    {legacySubscriptions.length > 0 && <p className="mt-4 text-xs text-slate-500">Legacy monthly subscriptions: {legacySubscriptions.length}. New packages are billed monthly per order and do not renew automatically.</p>}
    <p className="mt-4 text-xs text-slate-500">Delivery status is a human-admin action; Kora does not claim guaranteed results or send unsolicited outreach.</p></section>;
}
