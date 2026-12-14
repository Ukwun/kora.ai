import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { postgresEnabled } from "@/lib/db";
import { getSessionFromRequest } from "@/lib/session";
import { canPerformAction } from "@/lib/security";
import { scheduleInterview } from "@/lib/owner-network";

export async function POST(request: NextRequest) {
  const session = await getSessionFromRequest(request);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!postgresEnabled) return NextResponse.json({ error: "Interview scheduling requires the production PostgreSQL database." }, { status: 503 });
  if (!canPerformAction(session, "all_data_access")) return NextResponse.json({ error: "Only a workspace owner or admin can schedule interviews." }, { status: 403 });
  const parsed = z.object({ applicationId: z.string().min(1), startsAt: z.string().datetime(), endsAt: z.string().datetime().optional(), location: z.string().trim().max(240).optional(), notes: z.string().trim().max(1000).optional() }).safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Provide a valid interview date and time." }, { status: 400 });
  try { return NextResponse.json({ success: true, data: await scheduleInterview(session.id, parsed.data) }, { status: 201 }); }
  catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "Interview could not be scheduled." }, { status: 400 }); }
}
