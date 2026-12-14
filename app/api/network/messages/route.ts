import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { postgresEnabled } from "@/lib/db";
import { getSessionFromRequest } from "@/lib/session";
import { listOwnerMessages, sendOwnerMessage } from "@/lib/owner-network";

export async function GET(request: NextRequest) {
  const session = await getSessionFromRequest(request);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!postgresEnabled) return NextResponse.json({ error: "Owner messages require the production PostgreSQL database." }, { status: 503 });
  if (session.role !== "owner") return NextResponse.json({ error: "Only verified business owners can use owner messages." }, { status: 403 });
  const threadId = request.nextUrl.searchParams.get("threadId");
  if (!threadId) return NextResponse.json({ error: "Choose a conversation." }, { status: 400 });
  return NextResponse.json({ success: true, data: await listOwnerMessages(session.id, threadId) });
}

export async function POST(request: NextRequest) {
  const session = await getSessionFromRequest(request);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!postgresEnabled) return NextResponse.json({ error: "Owner messages require the production PostgreSQL database." }, { status: 503 });
  if (session.role !== "owner") return NextResponse.json({ error: "Only verified business owners can use owner messages." }, { status: 403 });
  const parsed = z.object({ otherUserId: z.string().min(1), threadId: z.string().optional(), content: z.string().trim().min(1).max(4000) }).safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Write a message before sending." }, { status: 400 });
  try { return NextResponse.json({ success: true, data: await sendOwnerMessage(session.id, parsed.data.otherUserId, parsed.data.content, parsed.data.threadId) }, { status: 201 }); }
  catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "The owner message could not be sent." }, { status: 400 }); }
}
