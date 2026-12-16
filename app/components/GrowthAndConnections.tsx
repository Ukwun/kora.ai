"use client";

import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import { leadPackageIds, leadPackages, type LeadPackageId } from "@/lib/lead-service-packages";
import DashboardNavigation from "@/app/components/DashboardNavigation";

type LeadRequest = {
  id: string;
  title: string;
  createdAt: string;
  data: {
    packageLabel?: string;
    fulfillmentStatus?: string;
    paymentStatus?: string;
    requestedVolume?: number;
    priceNGN?: number;
    leadOrderId?: string;
    campaign?: { title: string; durationDays: number } | null;
    targeting?: { country?: string; region?: string };
  };
};
type LeadOrder = {
  id: string;
  status: string;
  data: { packageLabel?: string; requestedVolume?: number; priceNGN?: number; paymentStatus?: string; leadRequestId?: string };
};
type DeliveredLead = {
  id: string;
  title: string;
  data: { company?: string; jobTitle?: string; email?: string; phone?: string; country?: string; region?: string; verifiedAt?: string };
};

type IntegrationState = { connected: boolean; requestedAt: string | null; capability: string; oauthConfigured?: boolean; message: string };

const fieldClass = "mt-1 w-full rounded-xl border border-white/10 bg-[#0b0b14] px-3 py-2.5 text-sm text-white outline-none transition focus:border-violet-300/50";
const buttonClass = "rounded-xl border border-violet-300/30 bg-violet-500/10 px-4 py-2.5 text-sm font-medium text-violet-100 transition hover:bg-violet-500/20 disabled:cursor-not-allowed disabled:opacity-50";
const splitValues = (value: string) => value.split(",").map((item) => item.trim()).filter(Boolean);
const browserAlertsChanged = "kora-browser-alerts-change";
const subscribeToBrowserAlerts = (notify: () => void) => {
  window.addEventListener("storage", notify);
  window.addEventListener(browserAlertsChanged, notify);
  return () => {
    window.removeEventListener("storage", notify);
    window.removeEventListener(browserAlertsChanged, notify);
  };
};
const getBrowserAlertsSnapshot = () => "Notification" in window &&
  Notification.permission === "granted" &&
  window.localStorage.getItem("kora-browser-alerts") === "enabled";

export function GrowthAndConnections({ canManage }: { canManage: boolean }) {
  const [tab, setTab] = useState<"leads" | "connections">("leads");
  const [selectedPackage, setSelectedPackage] = useState<LeadPackageId>("starter");
  const [requests, setRequests] = useState<LeadRequest[]>([]);
  const [orders, setOrders] = useState<LeadOrder[]>([]);
  const [deliveries, setDeliveries] = useState<DeliveredLead[]>([]);
  const [whatsapp, setWhatsapp] = useState<IntegrationState | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [confirmed, setConfirmed] = useState(false);

  useEffect(() => {
    let active = true;
    const loadLeadService = async () => {
      const response = await fetch("/api/lead-service", { cache: "no-store" });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? "Could not load your lead packages.");
      if (active) {
        setRequests(Array.isArray(result.data) ? result.data : []);
        setOrders(Array.isArray(result.orders) ? result.orders : []);
        setDeliveries(Array.isArray(result.deliveries) ? result.deliveries : []);
      }
    };
    const refresh = () => { void loadLeadService().catch((cause) => { if (active) setError(cause instanceof Error ? cause.message : "Could not refresh lead package status."); }); };
    void Promise.all([
      fetch("/api/lead-service", { cache: "no-store" }).then(async (response) => ({ ok: response.ok, result: await response.json() })),
      fetch("/api/integrations", { cache: "no-store" }).then(async (response) => ({ ok: response.ok, result: await response.json() })),
    ]).then(([leadResult, integrationResult]) => {
      if (!active) return;
      if (leadResult.ok && Array.isArray(leadResult.result.data)) {
        setRequests(leadResult.result.data);
        setOrders(Array.isArray(leadResult.result.orders) ? leadResult.result.orders : []);
        setDeliveries(Array.isArray(leadResult.result.deliveries) ? leadResult.result.deliveries : []);
      }
      if (integrationResult.ok) setWhatsapp(integrationResult.result.data?.whatsapp ?? null);
    }).catch(() => {
      if (active) setError("Growth and connection details could not be loaded. Refresh this page to try again.");
    });
    const interval = window.setInterval(refresh, 30_000);
    window.addEventListener("kora:realtime-update", refresh);
    return () => { active = false; window.clearInterval(interval); window.removeEventListener("kora:realtime-update", refresh); };
  }, []);

  async function checkoutLeadRequest(requestId: string) {
    setBusy(true); setError(""); setNotice("");
    try {
      const response = await fetch("/api/lead-service/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ requestId }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? "Checkout could not be started.");
      if (typeof result.authorizationUrl !== "string") throw new Error("Paystack did not return a valid checkout link.");
      window.location.assign(result.authorizationUrl);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Checkout could not be started.");
      setBusy(false);
    }
  }

  async function requestLeadReview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canManage) return;
    setBusy(true); setError(""); setNotice("");
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    const body = {
      package: form.get("package"),
      country: form.get("country"),
      region: form.get("region") || undefined,
      jobTitles: splitValues(String(form.get("jobTitles") ?? "")),
      industries: splitValues(String(form.get("industries") ?? "")),
      companySize: form.get("companySize"),
      ageMin: form.get("ageMin") ? Number(form.get("ageMin")) : undefined,
      ageMax: form.get("ageMax") ? Number(form.get("ageMax")) : undefined,
      interests: splitValues(String(form.get("interests") ?? "")),
      acceptsReviewTerms: form.get("acceptsReviewTerms") === "on",
    };
    try {
      const response = await fetch("/api/lead-service", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? "The lead-service review could not be requested.");
      setRequests((current) => [result.data, ...current]);
      formElement.reset();
      setSelectedPackage("starter");
      setNotice("Your package brief is saved. Once availability is approved, you can pay securely at the listed price.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The lead-service review could not be requested.");
    } finally {
      setBusy(false);
    }
  }

  async function requestWhatsApp() {
    if (!canManage || !confirmed) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const response = await fetch("/api/integrations", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ provider: "whatsapp", businessAccountConfirmed: true }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? "The connection request could not be saved.");
      setWhatsapp((current) => current ? { ...current, requestedAt: result.data.requestedAt, connected: result.data.connected } : current);
      setNotice(result.data.message);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The connection request could not be saved.");
    } finally {
      setBusy(false);
    }
  }

  async function connectWhatsApp() {
    setBusy(true); setError("");
    try {
      const response = await fetch("/api/integrations/whatsapp/connect", { cache: "no-store" });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? "WhatsApp connection is not configured.");
      window.location.assign(result.url);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "WhatsApp connection is not configured."); setBusy(false); }
  }

  const selectedCampaign = leadPackages[selectedPackage].campaign;

  return <section className="overflow-hidden rounded-2xl border border-white/10 bg-white/[0.025]">
    <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/10 px-5 py-5 sm:px-6">
      <div><p className="text-xs uppercase tracking-[0.18em] text-violet-300">Growth and connections</p><h2 className="mt-2 text-xl font-semibold">Bring the next opportunity into view</h2><p className="mt-1 text-sm text-slate-400">Request verified prospects for your approved audience or check your business messaging connection.</p></div>
      <div className="flex gap-2" role="tablist" aria-label="Growth options">
        <button type="button" role="tab" aria-selected={tab === "leads"} onClick={() => setTab("leads")} className={`rounded-lg px-3 py-2 text-sm transition ${tab === "leads" ? "bg-violet-500/20 text-violet-100" : "text-slate-400 hover:text-white"}`}>Lead service</button>
        <button type="button" role="tab" aria-selected={tab === "connections"} onClick={() => setTab("connections")} className={`rounded-lg px-3 py-2 text-sm transition ${tab === "connections" ? "bg-violet-500/20 text-violet-100" : "text-slate-400 hover:text-white"}`}>Connections</button>
      </div>
    </div>
    <div className="p-5 sm:p-6">
      {error && <p role="alert" className="mb-4 rounded-xl border border-rose-300/20 bg-rose-500/10 px-4 py-3 text-sm text-rose-100">{error}</p>}
      {notice && <p role="status" className="mb-4 rounded-xl border border-emerald-300/20 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-100">{notice}</p>}
      {tab === "leads" ? <div className="grid gap-6 xl:grid-cols-[1fr_0.8fr]">
        <form onSubmit={(event) => void requestLeadReview(event)} className="space-y-4">
          <div><h3 className="font-medium">Build your prospect brief</h3><p className="mt-1 text-sm text-slate-400">Choose a monthly verified-prospect package and describe the audience. Each payment covers the package’s total prospect quantity; place a new order each month if needed. No automatic renewal.</p></div>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="text-sm text-slate-300">Prospect package<select name="package" value={selectedPackage} onChange={(event) => setSelectedPackage(leadPackageIds.find((id) => id === event.currentTarget.value) ?? "starter")} className={fieldClass}>{leadPackageIds.map((id) => { const offer = leadPackages[id]; return <option key={id} value={id}>{offer.label} · {offer.prospects} prospects · ₦{offer.priceNGN.toLocaleString("en-NG")} / month</option>; })}</select></label>
            <label className="text-sm text-slate-300">Country<input name="country" required minLength={2} maxLength={80} placeholder="For example, Ghana, Japan or the UK" className={fieldClass} /></label>
            <label className="text-sm text-slate-300">State, region or city<input name="region" maxLength={100} placeholder="Optional" className={fieldClass} /></label>
            <label className="text-sm text-slate-300">Company size<select name="companySize" defaultValue="any" className={fieldClass}><option value="any">Any size</option><option value="1-10">1–10 people</option><option value="11-50">11–50 people</option><option value="51-200">51–200 people</option><option value="201+">201+ people</option></select></label>
            <label className="text-sm text-slate-300 sm:col-span-2">Job titles, separated by commas<input name="jobTitles" required placeholder="For example, Operations Manager, Founder" className={fieldClass} /></label>
            <label className="text-sm text-slate-300 sm:col-span-2">Industries<input name="industries" placeholder="For example, hospitality, retail" className={fieldClass} /></label>
            <label className="text-sm text-slate-300">Adult age range, optional<input name="ageMin" type="number" min="18" max="100" placeholder="Minimum age" className={fieldClass} /></label>
            <label className="text-sm text-slate-300"> <input name="ageMax" type="number" min="18" max="100" placeholder="Maximum age" className={fieldClass} /></label>
            <label className="text-sm text-slate-300 sm:col-span-2">Relevant professional interests<input name="interests" placeholder="For example, inventory management, online sales" className={fieldClass} /></label>
          </div>
          <p className="text-xs leading-5 text-slate-500">Choose any country or region worldwide. International sourcing and campaign targeting are subject to local data rules, platform availability, and review.</p>
          {selectedCampaign ? (
            <div className="rounded-xl border border-violet-300/15 bg-violet-500/[0.06] p-4">
              <h4 className="text-sm font-medium text-slate-100">{selectedCampaign.title}</h4>
              <p className="mt-2 text-xs leading-5 text-slate-400">{selectedCampaign.summary}</p>
              <ul className="mt-3 space-y-2">
                {selectedCampaign.deliverables.map((item) => <li key={item} className="flex items-start gap-2 text-xs leading-5 text-slate-300"><span aria-hidden="true" className="mt-0.5 text-violet-300">✓</span>{item}</li>)}
              </ul>
              <p className="mt-3 text-xs leading-5 text-slate-500">Ad-ready planning and copy are included. This package does not place or fund advertisements; account access, channel, budget and any launch are confirmed separately.</p>
            </div>
          ) : <p className="rounded-xl border border-white/10 bg-black/20 p-4 text-xs leading-5 text-slate-400">Kora Starter does not include a campaign plan. Choose Growth, Scale or Enterprise to add a targeted campaign plan.</p>}
          <label className="flex items-start gap-3 text-xs leading-5 text-slate-400"><input name="acceptsReviewTerms" type="checkbox" required className="mt-1 accent-violet-400" /><span>I understand the listed price is charged for each monthly package I order. It does not auto-renew; each package includes its stated total prospect quantity. Availability and my brief are confirmed before checkout; fulfillment starts only after Paystack confirms payment. Delivered contacts must match my approved targeting, have current professional contact verification and documented explicit consent. No conversion is guaranteed.</span></label>
          <button type="submit" disabled={!canManage || busy} className={buttonClass}>{busy ? "Saving request…" : canManage ? "Request package review" : "Ask a workspace owner to request a review"}</button>
          <p className="text-xs leading-5 text-slate-500">We do not support targeting based on sensitive personal traits such as health, religion, race or political views. Only adult professional audiences are eligible for review.</p>
          <div className="rounded-xl border border-white/10 bg-black/20 p-4 text-xs leading-5 text-slate-400">
            <p><strong className="text-slate-200">48-hour fulfilment window:</strong> starts only after payment is confirmed and your complete targeting brief is approved. Each delivered contact is checked for current email, company and role information and documented opt-in.</p>
            <p className="mt-2">A valid prospect must match the agreed criteria and have a traceable source plus a usable contact route. Duplicates, invalid records, and material criteria failures are covered by a replacement policy confirmed in the final offer. Complex or specialist targeting may require a custom quote.</p>
          </div>
          <div className="rounded-xl border border-violet-300/10 bg-violet-500/[0.04] p-4">
            <h4 className="text-sm font-medium text-slate-200">International campaign review</h4>
            <p className="mt-2 text-xs leading-5 text-slate-400">Growth includes a one-day campaign plan, Scale includes three days, and Enterprise includes seven days. Campaign copy is tailored to the approved audience brief. This package does not place or fund ads; the platform, budget and launch must be confirmed separately.</p>
          </div>
        </form>
        <aside className="rounded-xl border border-white/10 bg-black/20 p-4 sm:p-5">
          <h3 className="font-medium">Your packages and orders</h3>
          <p className="mt-1 text-sm leading-5 text-slate-400">Pay securely after a team member confirms availability. Verified leads appear here after they are delivered.</p>
          {requests.length ? <ul className="mt-4 space-y-3">{requests.map((item) => {
            const order = orders.find((candidate) => candidate.data.leadRequestId === item.id);
            return <li key={item.id} className="rounded-lg border border-white/10 px-3 py-3">
              <p className="text-sm font-medium">{item.data.packageLabel ?? item.title}</p>
              <p className="mt-1 text-xs text-slate-400">{item.data.targeting?.country}{item.data.targeting?.region ? ` · ${item.data.targeting.region}` : ""} · {item.data.requestedVolume ?? "Custom"} prospects · ₦{Number(item.data.priceNGN ?? 0).toLocaleString("en-NG")} / month per order{item.data.campaign ? ` · ${item.data.campaign.durationDays}-day campaign plan` : ""}</p>
              <p className="mt-2 text-xs text-amber-200">{item.data.fulfillmentStatus === "brief_approved" ? order?.status === "paid" ? "Paid · sourcing and verification in progress" : order?.data.paymentStatus === "pending" ? "Checkout started · payment confirmation pending" : order?.data.paymentStatus === "initializing" ? "Secure checkout is being prepared" : "Brief and availability approved · ready for secure checkout" : item.data.fulfillmentStatus === "custom_quote_required" ? "Custom quote required" : item.data.fulfillmentStatus === "unavailable" ? "Not available" : "Availability review pending"}</p>
              {item.data.fulfillmentStatus === "brief_approved" && order?.status !== "paid" && order?.data.paymentStatus !== "initializing" && <button type="button" disabled={!canManage || busy} onClick={() => void checkoutLeadRequest(item.id)} className={`${buttonClass} mt-3`}>{busy ? "Opening secure checkout…" : `Pay ₦${Number(item.data.priceNGN ?? 0).toLocaleString("en-NG")}`}</button>}
            </li>;
          })}</ul> : <p className="mt-4 rounded-lg border border-dashed border-white/10 p-4 text-sm text-slate-500">No package requests yet.</p>}
          {deliveries.length > 0 && <div className="mt-6 border-t border-white/10 pt-5"><h4 className="font-medium">Verified leads delivered</h4><ul className="mt-3 space-y-3">{deliveries.map((lead) => <li key={lead.id} className="rounded-lg border border-emerald-300/15 bg-emerald-500/[0.04] px-3 py-3"><p className="text-sm font-medium">{lead.title}</p><p className="mt-1 text-xs text-slate-300">{lead.data.jobTitle}{lead.data.company ? ` · ${lead.data.company}` : ""} · {lead.data.country}{lead.data.region ? `, ${lead.data.region}` : ""}</p><p className="mt-1 text-xs text-violet-100">{lead.data.email}{lead.data.phone ? ` · ${lead.data.phone}` : ""}</p><p className="mt-2 text-xs text-slate-500">{lead.data.verifiedAt ? `Contact checked ${new Date(lead.data.verifiedAt).toLocaleDateString()}` : "Contact verification recorded"}</p></li>)}</ul></div>}
        </aside>
      </div> : <div className="grid gap-5 md:grid-cols-[1fr_0.8fr]">
        <div><div className="flex items-center gap-3"><span aria-hidden="true" className={`h-2.5 w-2.5 rounded-full ${whatsapp?.connected ? "bg-emerald-400" : "bg-amber-300"}`} /><h3 className="font-medium">WhatsApp Business</h3><span className="rounded-full border border-amber-300/20 px-2.5 py-1 text-xs text-amber-100">{whatsapp?.connected ? "Connected" : whatsapp?.requestedAt ? "Request recorded" : "Not connected"}</span></div>
          <p className="mt-3 text-sm leading-6 text-slate-400">{whatsapp?.message ?? "Checking connection status…"}</p>
          {whatsapp?.requestedAt && <p className="mt-2 text-xs text-slate-500">Request recorded {new Date(whatsapp.requestedAt).toLocaleDateString()}.</p>}
        </div>
        <div className="rounded-xl border border-white/10 bg-black/20 p-4">
          <p className="text-sm font-medium">Connection is not available yet</p>
          <p className="mt-2 text-sm leading-6 text-slate-400">A real connection needs Meta Business authorization, secure token storage and customer opt-in controls. Until those are configured, Kora will not read conversations or send messages.</p>
          {canManage && !whatsapp?.requestedAt && <label className="mt-4 flex items-start gap-3 text-xs leading-5 text-slate-400"><input type="checkbox" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} className="mt-1 accent-violet-400" /><span>I am authorized to request setup for this workspace’s WhatsApp Business account.</span></label>}
          {canManage && whatsapp?.oauthConfigured && <button type="button" disabled={busy} onClick={() => void connectWhatsApp()} className={`${buttonClass} mt-3`}>{busy ? "Opening Meta…" : "Connect WhatsApp Business"}</button>}
          {canManage && !whatsapp?.oauthConfigured && !whatsapp?.requestedAt && <button type="button" disabled={!confirmed || busy} onClick={() => void requestWhatsApp()} className={`${buttonClass} mt-3`}>{busy ? "Recording request…" : "Record setup request"}</button>}
          {whatsapp?.requestedAt && <p className="mt-3 text-xs text-slate-400">No customer has been contacted. Customer consent and message approval will be required before any future outreach.</p>}
        </div>
      </div>}
    </div>
  </section>;
}

export function BrowserActivityAlerts({ activity }: { activity: Array<{ id: string; type: string; createdAt: string }> }) {
  const [permission, setPermission] = useState<NotificationPermission | "unsupported">("default");
  const [open, setOpen] = useState(false);
  const enabled = useSyncExternalStore(subscribeToBrowserAlerts, getBrowserAlertsSnapshot, () => false);
  const lastSeen = useRef("");

  useEffect(() => {
    if (!enabled || !activity.length) return;
    const latest = activity[0];
    if (!lastSeen.current) { lastSeen.current = latest.id; return; }
    if (latest.id === lastSeen.current) return;
    const unseen = activity.find((event) => event.id !== lastSeen.current);
    lastSeen.current = latest.id;
    if (!unseen || Notification.permission !== "granted") return;
    const readable = unseen.type.replace(/[_-]+/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
    new Notification("A workspace update is ready", { body: `A new ${readable.toLowerCase()} was recorded in your workspace.`, tag: unseen.id });
  }, [activity, enabled]);

  async function toggleAlerts() {
    if (!("Notification" in window)) { setPermission("unsupported"); return; }
    if (enabled) {
      window.localStorage.removeItem("kora-browser-alerts");
      window.dispatchEvent(new Event(browserAlertsChanged));
      return;
    }
    const next = Notification.permission === "default" ? await Notification.requestPermission() : Notification.permission;
    setPermission(next);
    if (next === "granted") {
      window.localStorage.setItem("kora-browser-alerts", "enabled");
      lastSeen.current = activity[0]?.id ?? "";
      window.dispatchEvent(new Event(browserAlertsChanged));
    }
  }

  return <><DashboardNavigation /><div className="relative">
    <button type="button" onClick={() => setOpen((value) => !value)} aria-expanded={open} aria-label={`Workspace activity, ${activity.length} recent updates`} className="rounded-lg border border-white/15 px-3 py-2 text-sm text-slate-300 transition hover:border-violet-300/40 hover:text-white">Updates <span className="ml-1 rounded-full bg-violet-500/20 px-2 py-0.5 text-xs">{activity.length}</span></button>
    {open && <div className="absolute right-0 top-full z-20 mt-2 w-[min(22rem,90vw)] rounded-xl border border-white/10 bg-[#11111c] p-4 shadow-2xl">
      <div className="flex items-start justify-between gap-3"><div><p className="font-medium">Workspace updates</p><p className="mt-1 text-xs leading-5 text-slate-400">{enabled ? "Browser alerts are on while this dashboard is open." : "Turn on browser alerts to hear about new activity while this dashboard is open."}</p></div><button type="button" onClick={() => setOpen(false)} aria-label="Close updates" className="text-lg leading-none text-slate-400">×</button></div>
      <button type="button" onClick={() => void toggleAlerts()} disabled={permission === "unsupported" || permission === "denied"} className={`${buttonClass} mt-3 w-full`}>{permission === "unsupported" ? "Browser alerts are not supported" : permission === "denied" ? "Allow alerts in browser settings" : enabled ? "Turn off browser alerts" : "Turn on browser alerts"}</button>
      <ul className="mt-4 max-h-56 space-y-2 overflow-auto">{activity.slice(0, 5).map((event) => <li key={event.id} className="rounded-lg border border-white/5 bg-white/[0.025] px-3 py-2"><p className="text-sm">{event.type.replace(/[_-]+/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase())}</p><p className="mt-1 text-xs text-slate-500">{new Date(event.createdAt).toLocaleString()}</p></li>)}</ul>
    </div>}
  </div></>;
}
