import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { postgresEnabled } from "@/lib/db";
import { getSessionFromRequest } from "@/lib/session";
import { listHiringMessages, sendHiringMessage } from "@/lib/owner-network";

export async function GET(request: NextRequest) {
  const session = await getSessionFromRequest(request);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!postgresEnabled) return NextResponse.json({ error: "Hiring messages require the production PostgreSQL database." }, { status: 503 });
  const applicationId = request.nextUrl.searchParams.get("applicationId");
  if (!applicationId) return NextResponse.json({ error: "Choose an application." }, { status: 400 });
  try { return NextResponse.json({ success: true, data: await listHiringMessages(session.id, applicationId) }); }
  catch { return NextResponse.json({ error: "Hiring conversation unavailable." }, { status: 403 }); }
}

export async function POST(request: NextRequest) {
  const session = await getSessionFromRequest(request);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!postgresEnabled) return NextResponse.json({ error: "Hiring messages require the production PostgreSQL database." }, { status: 503 });
  const parsed = z.object({ applicationId: z.string().min(1), content: z.string().trim().min(1).max(4000) }).safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Write a message before sending." }, { status: 400 });
  try { return NextResponse.json({ success: true, data: await sendHiringMessage(session.id, parsed.data.applicationId, parsed.data.content) }, { status: 201 }); }
  catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "Hiring message could not be sent." }, { status: 403 }); }
}
