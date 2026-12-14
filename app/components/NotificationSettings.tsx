"use client";

import { useEffect, useState } from "react";

type Preferences = {
  emailEnabled: boolean;
  browserEnabled: boolean;
  digest: "daily" | "weekly" | "never";
  events: Record<string, boolean>;
};

const labels: Record<string, string> = {
  customerCreated: "New customers",
  overdueInvoice: "Overdue invoices",
  taskAssigned: "Assigned tasks",
  paymentFailed: "Failed payments",
  aiRecommendation: "AI recommendations",
  integrationEvent: "Payments and integrations",
  leadUpdate: "Lead-service updates",
};

export default function NotificationSettings() {
  const [preferences, setPreferences] = useState<Preferences | null>(null);
  const [marketingEmailOptIn, setMarketingEmailOptIn] = useState(false);
  const [emailDeliveryConfigured, setEmailDeliveryConfigured] = useState(false);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void Promise.all([
      fetch("/api/notifications", { cache: "no-store" }).then(async (response) => ({ response, result: await response.json() })),
      fetch("/api/marketing-preference", { cache: "no-store" }).then(async (response) => ({ response, result: await response.json() })),
    ]).then(([notifications, marketing]) => {
      if (!notifications.response.ok) throw new Error(notifications.result.error ?? "Notification preferences could not be loaded.");
      if (!marketing.response.ok) throw new Error(marketing.result.error ?? "Marketing email preference could not be loaded.");
      setPreferences(notifications.result.data?.preferences ?? null);
      setEmailDeliveryConfigured(notifications.result.data?.emailDeliveryConfigured === true);
      setMarketingEmailOptIn(marketing.result.data?.marketingEmailOptIn === true);
    }).catch((error: unknown) => setNotice(error instanceof Error ? error.message : "Email preferences could not be loaded."));
  }, []);

  async function save(next: Preferences) {
    setPreferences(next); setBusy(true); setNotice("");
    try {
      const response = await fetch("/api/notifications", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(next) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? "Could not save notification preferences.");
      setNotice("Notification preferences saved.");
    } catch (error) { setNotice(error instanceof Error ? error.message : "Could not save notification preferences."); }
    finally { setBusy(false); }
  }

  async function saveMarketingPreference(optIn: boolean) {
    setBusy(true); setNotice("");
    try {
      const response = await fetch("/api/marketing-preference", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ marketingEmailOptIn: optIn }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? "Could not save your marketing email preference.");
      setMarketingEmailOptIn(result.data.marketingEmailOptIn === true);
      setNotice(optIn ? "You are opted in to Kora product emails." : "You are opted out of Kora product emails.");
    } catch (error) { setNotice(error instanceof Error ? error.message : "Could not save your marketing email preference."); }
    finally { setBusy(false); }
  }

  if (!preferences) return null;
  return <section className="rounded-2xl border border-white/10 bg-white/[0.025] p-5 sm:p-6">
    <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-start"><div><p className="text-xs uppercase tracking-[0.18em] text-violet-300">Notifications</p><h2 className="mt-2 text-xl font-semibold">Choose how Kora keeps you informed</h2><p className="mt-1 text-sm leading-6 text-slate-400">Service notifications are separate from optional Kora product marketing. Unsubscribing from marketing never disables account, payment, or service notices.</p></div>{notice && <p role="status" className="text-sm text-emerald-200">{notice}</p>}</div>
    {!emailDeliveryConfigured && <p role="status" className="mt-4 rounded-lg border border-amber-300/20 bg-amber-500/[0.06] px-3 py-2 text-xs text-amber-100">Email delivery is not configured in this deployment. Browser alerts remain available.</p>}
    <div className="mt-5 grid gap-4 md:grid-cols-3">
      <label className="flex items-center gap-3 rounded-xl border border-white/10 bg-black/20 p-4 text-sm"><input type="checkbox" checked={preferences.emailEnabled} disabled={busy} onChange={(event) => void save({ ...preferences, emailEnabled: event.target.checked })} className="accent-violet-400" /> Email alerts</label>
      <label className="flex items-center gap-3 rounded-xl border border-white/10 bg-black/20 p-4 text-sm"><input type="checkbox" checked={preferences.browserEnabled} disabled={busy} onChange={(event) => void save({ ...preferences, browserEnabled: event.target.checked })} className="accent-violet-400" /> Browser alerts</label>
      <label className="rounded-xl border border-white/10 bg-black/20 p-4 text-sm">Digest frequency<select value={preferences.digest} disabled={busy} onChange={(event) => void save({ ...preferences, digest: event.target.value as Preferences["digest"] })} className="mt-2 w-full rounded-lg border border-white/10 bg-[#0b0b14] px-3 py-2 text-sm"><option value="daily">Daily</option><option value="weekly">Weekly</option><option value="never">Never</option></select></label>
    </div>
    <div className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">{Object.entries(labels).map(([key, label]) => <label key={key} className="flex items-center gap-3 rounded-lg border border-white/5 px-3 py-2 text-sm text-slate-300"><input type="checkbox" checked={preferences.events[key] ?? true} disabled={busy} onChange={(event) => void save({ ...preferences, events: { ...preferences.events, [key]: event.target.checked } })} className="accent-violet-400" /> {label}</label>)}</div>
    <div className="mt-5 border-t border-white/10 pt-4"><label className="flex items-start gap-3 text-sm text-slate-300"><input type="checkbox" checked={marketingEmailOptIn} disabled={busy} onChange={(event) => void saveMarketingPreference(event.target.checked)} className="mt-1 accent-violet-400" /><span><strong className="font-medium text-white">Optional Kora product emails</strong><span className="mt-1 block text-xs leading-5 text-slate-500">Occasional product news and offers. You can opt out at any time; this does not change transactional email settings.</span></span></label></div>
  </section>;
}
