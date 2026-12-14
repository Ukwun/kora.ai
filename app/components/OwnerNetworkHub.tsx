"use client";

import { useEffect, useState } from "react";

type Owner = { userId: string; name: string; businessName: string; industry: string; headline?: string; bio?: string; location?: string; specialties: string[] };
type Connection = { id: string; otherUserId: string; otherName: string; otherBusinessName: string; status: string; direction: string };
type Thread = { id: string; otherUserId: string; otherName: string; otherBusinessName: string };
type Job = { id: string; businessName: string; title: string; description: string; location?: string; employmentType: string; status: string };
type Application = { id: string; jobId: string; candidateName: string; candidateEmail: string; coverNote: string; status: string };

const field = "w-full rounded-lg border border-white/10 bg-black/20 px-3 py-2.5 text-sm outline-none focus:border-violet-400";
const button = "rounded-lg bg-violet-500 px-3 py-2 text-xs font-semibold text-white transition hover:bg-violet-400 disabled:opacity-50";

export default function OwnerNetworkHub({ role }: { role: string }) {
  const isOwner = role === "owner";
  const canHire = ["owner", "admin"].includes(role);
  const [owners, setOwners] = useState<Owner[]>([]);
  const [connections, setConnections] = useState<Connection[]>([]);
  const [threads, setThreads] = useState<Thread[]>([]);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [notice, setNotice] = useState("");
  const [search, setSearch] = useState("");
  const [profile, setProfile] = useState({ headline: "", bio: "", location: "", website: "", specialties: "", visibility: "private" });
  const [job, setJob] = useState({ title: "", description: "", location: "", employmentType: "full_time", visibility: "network" });
  const [coverNote, setCoverNote] = useState<Record<string, string>>({});
  const [message, setMessage] = useState({ otherUserId: "", threadId: "", content: "" });
  const [candidate, setCandidate] = useState({ headline: "", bio: "", location: "", skills: "", availability: "", visibility: "private" });
  const [applications, setApplications] = useState<Application[]>([]);
  const [busy, setBusy] = useState(false);

  async function loadNetwork() {
    if (!isOwner) return;
    const response = await fetch(`/api/network?search=${encodeURIComponent(search)}`, { cache: "no-store" });
    if (!response.ok) { const result = await response.json().catch(() => ({})); setNotice(result.error ?? "Owner network is unavailable."); return; }
    const result = await response.json();
    setOwners(result.data?.owners ?? []); setConnections(result.data?.connections ?? []); setThreads(result.data?.threads ?? []);
    const current = result.data?.profile;
    if (current) setProfile({ headline: current.headline ?? "", bio: current.bio ?? "", location: current.location ?? "", website: current.website ?? "", specialties: (current.specialties ?? []).join(", "), visibility: current.visibility ?? "private" });
  }
  async function loadJobs() {
    const response = await fetch("/api/hiring", { cache: "no-store" });
    if (response.ok) setJobs((await response.json()).data ?? []);
  }
  async function loadCandidate() {
    const response = await fetch("/api/hiring/profile", { cache: "no-store" });
    if (response.ok) { const current = (await response.json()).data; if (current) setCandidate({ headline: current.headline ?? "", bio: current.bio ?? "", location: current.location ?? "", skills: (current.skills ?? []).join(", "), availability: current.availability ?? "", visibility: current.visibility ?? "private" }); }
  }
  async function loadApplications() {
    if (!canHire) return;
    const response = await fetch("/api/hiring/applications?mine=false", { cache: "no-store" });
    if (response.ok) setApplications((await response.json()).data ?? []);
  }
  useEffect(() => { const timer = window.setTimeout(() => { void loadNetwork(); void loadJobs(); void loadCandidate(); void loadApplications(); }, 0); return () => window.clearTimeout(timer); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  async function networkAction(body: Record<string, string>) {
    setBusy(true); setNotice("");
    try { const response = await fetch("/api/network", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }); const result = await response.json(); if (!response.ok) throw new Error(result.error); setNotice("Network action completed."); await loadNetwork(); } catch (error) { setNotice(error instanceof Error ? error.message : "Network action failed."); } finally { setBusy(false); }
  }
  async function saveProfile(event: React.FormEvent) {
    event.preventDefault(); setBusy(true); setNotice("");
    try { const response = await fetch("/api/network", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...profile, specialties: profile.specialties.split(",").map((item) => item.trim()).filter(Boolean), contactVisibility: "connections" }) }); const result = await response.json(); if (!response.ok) throw new Error(result.error); setNotice("Your owner profile was saved."); } catch (error) { setNotice(error instanceof Error ? error.message : "Profile could not be saved."); } finally { setBusy(false); }
  }
  async function sendMessage(event: React.FormEvent) {
    event.preventDefault(); setBusy(true);
    try { const response = await fetch("/api/network/messages", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(message) }); const result = await response.json(); if (!response.ok) throw new Error(result.error); setMessage({ ...message, threadId: result.data.threadId, content: "" }); setNotice("Message sent."); await loadNetwork(); } catch (error) { setNotice(error instanceof Error ? error.message : "Message could not be sent."); } finally { setBusy(false); }
  }
  async function createJob(event: React.FormEvent) {
    event.preventDefault(); setBusy(true);
    try { const response = await fetch("/api/hiring", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(job) }); const result = await response.json(); if (!response.ok) throw new Error(result.error); setJob({ title: "", description: "", location: "", employmentType: "full_time", visibility: "network" }); setNotice("Job published to the owner network."); await loadJobs(); } catch (error) { setNotice(error instanceof Error ? error.message : "Job could not be published."); } finally { setBusy(false); }
  }
  async function apply(jobId: string) {
    const note = coverNote[jobId]?.trim(); if (!note) return setNotice("Write a short cover note before applying."); setBusy(true);
    try { const response = await fetch("/api/hiring/applications", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jobId, coverNote: note }) }); const result = await response.json(); if (!response.ok) throw new Error(result.error); setNotice("Application submitted."); } catch (error) { setNotice(error instanceof Error ? error.message : "Application could not be submitted."); } finally { setBusy(false); }
  }
  async function saveCandidate(event: React.FormEvent) {
    event.preventDefault(); setBusy(true);
    try { const response = await fetch("/api/hiring/profile", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...candidate, skills: candidate.skills.split(",").map((item) => item.trim()).filter(Boolean) }) }); const result = await response.json(); if (!response.ok) throw new Error(result.error); setNotice("Candidate profile saved."); } catch (error) { setNotice(error instanceof Error ? error.message : "Candidate profile could not be saved."); } finally { setBusy(false); }
  }
  async function updateApplication(applicationId: string, status: string) {
    setBusy(true);
    try { const response = await fetch("/api/hiring/applications", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ applicationId, status }) }); const result = await response.json(); if (!response.ok) throw new Error(result.error); setNotice("Application status updated."); await loadApplications(); } catch (error) { setNotice(error instanceof Error ? error.message : "Application could not be updated."); } finally { setBusy(false); }
  }

  return <section className="rounded-2xl border border-violet-300/15 bg-violet-500/[0.025] p-5 sm:p-6">
    <div><p className="text-xs uppercase tracking-[0.18em] text-violet-300">Kora network and hiring</p><h2 className="mt-1 text-xl font-semibold">Connect with business owners and people</h2><p className="mt-1 text-sm leading-6 text-slate-400">Only published profiles are discoverable. Business records, customer data, and private workspace activity never appear here.</p></div>
    {notice && <p role="status" className="mt-4 rounded-lg border border-violet-300/20 bg-violet-500/10 px-3 py-2 text-sm text-violet-100">{notice}</p>}
    {isOwner && connections.length > 0 && <div className="mt-3 flex flex-wrap gap-2 text-xs text-slate-400"><span>Safety controls:</span>{connections.slice(0, 4).map((connection) => <button key={connection.id} type="button" className="rounded-md border border-white/10 px-2 py-1 hover:border-rose-300/30 hover:text-rose-100" onClick={() => { if (window.confirm(`Block ${connection.otherName}?`)) void networkAction({ action: "block", userId: connection.otherUserId }); }}>Block {connection.otherName}</button>)}</div>}
    {!isOwner && <form onSubmit={saveCandidate} className="mt-5 max-w-xl space-y-3 rounded-xl border border-white/10 bg-black/20 p-4"><h3 className="font-medium">Candidate profile</h3><input className={field} placeholder="Professional headline" value={candidate.headline} onChange={(e) => setCandidate({ ...candidate, headline: e.target.value })} /><textarea className={field} placeholder="Experience and what you are looking for" value={candidate.bio} onChange={(e) => setCandidate({ ...candidate, bio: e.target.value })} /><input className={field} placeholder="Skills, comma separated" value={candidate.skills} onChange={(e) => setCandidate({ ...candidate, skills: e.target.value })} /><input className={field} placeholder="Availability" value={candidate.availability} onChange={(e) => setCandidate({ ...candidate, availability: e.target.value })} /><select className={field} value={candidate.visibility} onChange={(e) => setCandidate({ ...candidate, visibility: e.target.value })}><option value="private">Private</option><option value="network">Visible to hiring businesses</option></select><button className={button} disabled={busy}>Save candidate profile</button></form>}
    {canHire && applications.length > 0 && <div className="mt-5 rounded-xl border border-white/10 bg-black/20 p-4"><h3 className="font-medium">Applicant review</h3><div className="mt-3 grid gap-2 sm:grid-cols-2">{applications.map((application) => <article key={application.id} className="rounded-lg border border-white/5 p-3"><p className="text-sm font-medium">{application.candidateName}</p><p className="text-xs text-slate-500">{application.candidateEmail}</p><p className="mt-2 text-xs leading-5 text-slate-400">{application.coverNote}</p><select className={`${field} mt-2`} value={application.status} onChange={(e) => void updateApplication(application.id, e.target.value)}><option value="submitted">Submitted</option><option value="reviewing">Reviewing</option><option value="shortlisted">Shortlisted</option><option value="interview">Interview</option><option value="offered">Offered</option><option value="hired">Hired</option><option value="rejected">Rejected</option></select></article>)}</div></div>}
    {isOwner && <div className="mt-5 grid gap-5 lg:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)]">
      <form onSubmit={saveProfile} className="space-y-3 rounded-xl border border-white/10 bg-black/20 p-4"><h3 className="font-medium">Your owner profile</h3><input className={field} placeholder="Headline" value={profile.headline} onChange={(e) => setProfile({ ...profile, headline: e.target.value })} /><textarea className={field} placeholder="What do you build?" value={profile.bio} onChange={(e) => setProfile({ ...profile, bio: e.target.value })} /><input className={field} placeholder="City or region" value={profile.location} onChange={(e) => setProfile({ ...profile, location: e.target.value })} /><input className={field} placeholder="Specialties, comma separated" value={profile.specialties} onChange={(e) => setProfile({ ...profile, specialties: e.target.value })} /><select className={field} value={profile.visibility} onChange={(e) => setProfile({ ...profile, visibility: e.target.value })}><option value="private">Private</option><option value="network">Visible to owner network</option></select><button className={button} disabled={busy}>Save profile</button></form>
      <div className="rounded-xl border border-white/10 bg-black/20 p-4"><div className="flex flex-wrap items-center justify-between gap-3"><h3 className="font-medium">Discover owners</h3><form onSubmit={(e) => { e.preventDefault(); void loadNetwork(); }} className="flex gap-2"><input className="rounded-lg border border-white/10 bg-black/20 px-3 py-2 text-xs" placeholder="Search industry or city" value={search} onChange={(e) => setSearch(e.target.value)} /><button className={button}>Search</button></form></div><div className="mt-3 grid gap-2 sm:grid-cols-2">{owners.map((owner) => <article key={owner.userId} className="rounded-lg border border-white/5 p-3"><p className="text-sm font-medium">{owner.name}</p><p className="text-xs text-violet-200">{owner.businessName} · {owner.industry}</p><p className="mt-1 text-xs text-slate-400">{owner.headline || owner.bio || "Business owner"}</p><button className="mt-3 rounded-md border border-violet-300/25 px-2 py-1 text-xs text-violet-100" disabled={busy} onClick={() => void networkAction({ action: "connect", userId: owner.userId })}>Connect</button></article>)}{owners.length === 0 && <p className="text-sm text-slate-500">No published owner profiles match this search.</p>}</div></div>
    </div>}
    {isOwner && <div className="mt-5 grid gap-5 lg:grid-cols-2"><div className="rounded-xl border border-white/10 bg-black/20 p-4"><h3 className="font-medium">Connections</h3><div className="mt-3 space-y-2">{connections.map((connection) => <div key={connection.id} className="flex items-center justify-between gap-3 rounded-lg border border-white/5 p-3"><span className="text-sm">{connection.otherName}<span className="block text-xs text-slate-500">{connection.otherBusinessName}</span></span>{connection.status === "pending" && connection.direction === "incoming" ? <div className="flex gap-2"><button className={button} onClick={() => void networkAction({ action: "accept", connectionId: connection.id })}>Accept</button><button className="rounded-lg border border-white/15 px-3 py-2 text-xs" onClick={() => void networkAction({ action: "decline", connectionId: connection.id })}>Decline</button></div> : <span className="text-xs text-slate-500">{connection.status}</span>}</div>)}{connections.length === 0 && <p className="text-sm text-slate-500">Your owner connections will appear here.</p>}</div></div><div className="rounded-xl border border-white/10 bg-black/20 p-4"><h3 className="font-medium">Owner messages</h3><div className="mt-3 space-y-2">{threads.map((thread) => <button key={thread.id} className="block w-full rounded-lg border border-white/5 p-3 text-left hover:border-violet-300/25" onClick={() => setMessage({ otherUserId: thread.otherUserId, threadId: thread.id, content: "" })}><p className="text-sm">{thread.otherName}</p><p className="text-xs text-slate-500">{thread.otherBusinessName}</p></button>)}{threads.length === 0 && <p className="text-sm text-slate-500">Accept a connection to start messaging.</p>}<form onSubmit={sendMessage} className="mt-3 flex gap-2"><input className={field} placeholder="Owner ID from a connection" value={message.otherUserId} onChange={(e) => setMessage({ ...message, otherUserId: e.target.value })} /><input className={field} placeholder="Message" value={message.content} onChange={(e) => setMessage({ ...message, content: e.target.value })} /><button className={button} disabled={busy}>Send</button></form></div></div></div>}
    <div className="mt-5 grid gap-5 lg:grid-cols-2"><div className="rounded-xl border border-white/10 bg-black/20 p-4"><h3 className="font-medium">Open roles</h3><div className="mt-3 space-y-3">{jobs.map((item) => <article key={item.id} className="rounded-lg border border-white/5 p-3"><div className="flex items-start justify-between gap-3"><div><p className="text-sm font-medium">{item.title}</p><p className="text-xs text-violet-200">{item.businessName} · {item.location || "Location flexible"}</p></div><span className="text-[10px] uppercase text-slate-500">{item.employmentType.replace("_", " ")}</span></div><p className="mt-2 text-xs leading-5 text-slate-400">{item.description}</p>{!canHire && <><textarea className={`${field} mt-3`} placeholder="Cover note (at least 20 characters)" value={coverNote[item.id] ?? ""} onChange={(e) => setCoverNote({ ...coverNote, [item.id]: e.target.value })} /><button className={`${button} mt-2`} disabled={busy} onClick={() => void apply(item.id)}>Apply</button></>}</article>)}{jobs.length === 0 && <p className="text-sm text-slate-500">No open roles are published yet.</p>}</div></div>{canHire && <form onSubmit={createJob} className="space-y-3 rounded-xl border border-white/10 bg-black/20 p-4"><h3 className="font-medium">Publish a job</h3><input className={field} required placeholder="Role title" value={job.title} onChange={(e) => setJob({ ...job, title: e.target.value })} /><textarea className={field} required placeholder="Describe the role, responsibilities, and expectations" value={job.description} onChange={(e) => setJob({ ...job, description: e.target.value })} /><div className="grid gap-2 sm:grid-cols-2"><input className={field} placeholder="Location or remote" value={job.location} onChange={(e) => setJob({ ...job, location: e.target.value })} /><select className={field} value={job.employmentType} onChange={(e) => setJob({ ...job, employmentType: e.target.value })}><option value="full_time">Full time</option><option value="part_time">Part time</option><option value="contract">Contract</option><option value="internship">Internship</option><option value="freelance">Freelance</option></select></div><button className={button} disabled={busy}>Publish role</button></form>}</div>
  </section>;
}
