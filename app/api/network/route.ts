import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { postgresEnabled } from "@/lib/db";
import { getSessionFromRequest } from "@/lib/session";
import { blockOwner, decideConnection, discoverOwners, getOwnerProfile, listConnections, listOwnerThreads, reportNetwork, requestConnection, saveOwnerProfile } from "@/lib/owner-network";

const profileSchema = z.object({
  headline: z.string().trim().max(160).optional(),
  bio: z.string().trim().max(1200).optional(),
  location: z.string().trim().max(120).optional(),
  website: z.string().url().max(300).optional().or(z.literal("")),
  specialties: z.array(z.string().trim().min(1).max(60)).max(12).default([]),
  visibility: z.enum(["private", "network"]),
  contactVisibility: z.enum(["hidden", "connections"]),
});

const unavailable = () => NextResponse.json({ error: "The owner network requires the production PostgreSQL database." }, { status: 503 });

export async function GET(request: NextRequest) {
  const session = await getSessionFromRequest(request);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!postgresEnabled) return unavailable();
  if (session.role !== "owner") return NextResponse.json({ error: "Only verified business owners can access the owner network." }, { status: 403 });
  try {
    const search = request.nextUrl.searchParams.get("search") ?? undefined;
    const [profile, owners, connections, threads] = await Promise.all([getOwnerProfile(session.id), discoverOwners(session.id, search), listConnections(session.id), listOwnerThreads(session.id)]);
    return NextResponse.json({ success: true, data: { profile, owners, connections, threads } });
  } catch (error) {
    console.error("Owner network read failed", error);
    return NextResponse.json({ error: "The owner network is temporarily unavailable." }, { status: 503 });
  }
}

export async function PATCH(request: NextRequest) {
  const session = await getSessionFromRequest(request);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!postgresEnabled) return unavailable();
  if (session.role !== "owner") return NextResponse.json({ error: "Only the business owner can publish an owner profile." }, { status: 403 });
  const parsed = profileSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Provide a valid owner profile." }, { status: 400 });
  const profile = await saveOwnerProfile(session.id, session.organizationId, parsed.data);
  return NextResponse.json({ success: true, data: profile });
}

export async function POST(request: NextRequest) {
  const session = await getSessionFromRequest(request);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!postgresEnabled) return unavailable();
  if (session.role !== "owner") return NextResponse.json({ error: "Only verified business owners can use the owner network." }, { status: 403 });
  const parsed = z.object({ action: z.enum(["connect", "accept", "decline", "block", "report"]), userId: z.string().optional(), connectionId: z.string().optional(), jobId: z.string().optional(), reason: z.string().trim().max(120).optional(), details: z.string().trim().min(10).max(1000).optional() }).safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Provide a valid network action." }, { status: 400 });
  try {
    if (parsed.data.action === "connect" && parsed.data.userId) return NextResponse.json({ success: true, data: await requestConnection(session.id, parsed.data.userId) }, { status: 201 });
    if (["accept", "decline"].includes(parsed.data.action) && parsed.data.connectionId) return NextResponse.json({ success: true, data: await decideConnection(session.id, parsed.data.connectionId, parsed.data.action === "accept" ? "accepted" : "declined") });
    if (parsed.data.action === "block" && parsed.data.userId) { await blockOwner(session.id, parsed.data.userId); return NextResponse.json({ success: true }); }
    if (parsed.data.action === "report" && (parsed.data.userId || parsed.data.jobId) && parsed.data.reason && parsed.data.details) return NextResponse.json({ success: true, data: await reportNetwork({ reporterId: session.id, reportedUserId: parsed.data.userId, reportedJobId: parsed.data.jobId, reason: parsed.data.reason, details: parsed.data.details }) }, { status: 201 });
    return NextResponse.json({ error: "That network action is incomplete." }, { status: 400 });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "The network action could not be completed." }, { status: 400 });
  }
}
