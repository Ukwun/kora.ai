import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { postgresEnabled } from "@/lib/db";
import { getSessionFromRequest } from "@/lib/session";
import { canPerformAction } from "@/lib/security";
import { createJob, listJobs, updateJob } from "@/lib/owner-network";

const unavailable = () => NextResponse.json({ error: "Hiring requires the production PostgreSQL database." }, { status: 503 });
const jobSchema = z.object({ title: z.string().trim().min(3).max(160), description: z.string().trim().min(20).max(5000), location: z.string().trim().max(160).optional(), employmentType: z.enum(["full_time", "part_time", "contract", "internship", "freelance"]), visibility: z.enum(["network", "private"]), status: z.enum(["draft", "open"]).default("open") });

export async function GET(request: NextRequest) {
  const session = await getSessionFromRequest(request);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!postgresEnabled) return unavailable();
  const mine = request.nextUrl.searchParams.get("mine") === "true";
  if (mine && !canPerformAction(session, "view_team_data") && !canPerformAction(session, "all_data_access")) return NextResponse.json({ error: "You do not have permission to view this hiring workspace." }, { status: 403 });
  return NextResponse.json({ success: true, data: await listJobs(session.id, mine) });
}

export async function POST(request: NextRequest) {
  const session = await getSessionFromRequest(request);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!postgresEnabled) return unavailable();
  if (!canPerformAction(session, "all_data_access")) return NextResponse.json({ error: "Only a workspace owner or admin can publish a job." }, { status: 403 });
  const parsed = jobSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Provide a title and a job description of at least 20 characters." }, { status: 400 });
  const job = await createJob({ ...parsed.data, organizationId: session.organizationId, createdBy: session.id });
  return NextResponse.json({ success: true, data: job }, { status: 201 });
}

export async function PATCH(request: NextRequest) {
  const session = await getSessionFromRequest(request);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!postgresEnabled) return unavailable();
  if (!canPerformAction(session, "all_data_access")) return NextResponse.json({ error: "Only a workspace owner or admin can manage job status." }, { status: 403 });
  const parsed = z.object({ jobId: z.string().min(1), status: z.enum(["draft", "open", "paused", "closed"]) }).safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Provide a valid job status." }, { status: 400 });
  const job = await updateJob(session.id, parsed.data.jobId, parsed.data.status);
  if (!job) return NextResponse.json({ error: "Job not found in this workspace." }, { status: 404 });
  return NextResponse.json({ success: true, data: job });
}
