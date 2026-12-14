import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { postgresEnabled, query } from "@/lib/db";
import { getSessionFromRequest } from "@/lib/session";
import { saveCandidateProfile } from "@/lib/owner-network";

const schema = z.object({ headline: z.string().trim().max(160).optional(), bio: z.string().trim().max(1500).optional(), location: z.string().trim().max(160).optional(), skills: z.array(z.string().trim().min(1).max(60)).max(20).default([]), availability: z.string().trim().max(120).optional(), visibility: z.enum(["private", "network"]) });

export async function GET(request: NextRequest) {
  const session = await getSessionFromRequest(request);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!postgresEnabled) return NextResponse.json({ error: "Candidate profiles require the production PostgreSQL database." }, { status: 503 });
  const result = await query(`SELECT user_id AS "userId", headline, bio, location, skills, availability, visibility FROM candidate_profiles WHERE user_id=$1`, [session.id]);
  return NextResponse.json({ success: true, data: result.rows[0] ?? null });
}

export async function PATCH(request: NextRequest) {
  const session = await getSessionFromRequest(request);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!postgresEnabled) return NextResponse.json({ error: "Candidate profiles require the production PostgreSQL database." }, { status: 503 });
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Provide a valid candidate profile." }, { status: 400 });
  return NextResponse.json({ success: true, data: await saveCandidateProfile(session.id, parsed.data) });
}
