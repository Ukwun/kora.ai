import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { postgresEnabled } from "@/lib/db";
import { getSessionFromRequest } from "@/lib/session";
import { canPerformAction } from "@/lib/security";
import { applyToJob, listApplications, updateApplication } from "@/lib/owner-network";

export async function GET(request: NextRequest) {
  const session = await getSessionFromRequest(request);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!postgresEnabled) return NextResponse.json({ error: "Applications require the production PostgreSQL database." }, { status: 503 });
  const mine = request.nextUrl.searchParams.get("mine") !== "false";
  if (!mine && !canPerformAction(session, "view_team_data") && !canPerformAction(session, "all_data_access")) return NextResponse.json({ error: "You do not have permission to view employer applications." }, { status: 403 });
  return NextResponse.json({ success: true, data: await listApplications(session.id, mine) });
}

export async function POST(request: NextRequest) {
  const session = await getSessionFromRequest(request);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!postgresEnabled) return NextResponse.json({ error: "Applications require the production PostgreSQL database." }, { status: 503 });
  const parsed = z.object({ jobId: z.string().min(1), coverNote: z.string().trim().min(20).max(3000) }).safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Add a cover note of at least 20 characters." }, { status: 400 });
  try { return NextResponse.json({ success: true, data: await applyToJob(session.id, parsed.data.jobId, parsed.data.coverNote) }, { status: 201 }); }
  catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "Application could not be submitted." }, { status: 400 }); }
}

export async function PATCH(request: NextRequest) {
  const session = await getSessionFromRequest(request);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!postgresEnabled) return NextResponse.json({ error: "Applications require the production PostgreSQL database." }, { status: 503 });
  if (!canPerformAction(session, "all_data_access")) return NextResponse.json({ error: "Only a workspace owner or admin can change application status." }, { status: 403 });
  const parsed = z.object({ applicationId: z.string().min(1), status: z.enum(["reviewing", "shortlisted", "interview", "offered", "hired", "rejected"]) }).safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Provide a valid application status." }, { status: 400 });
  const application = await updateApplication(session.id, parsed.data.applicationId, parsed.data.status);
  if (!application) return NextResponse.json({ error: "Application not found in this workspace." }, { status: 404 });
  return NextResponse.json({ success: true, data: application });
}
