import { query, withTransaction } from "./db";

export type OwnerProfile = {
  userId: string;
  organizationId: string;
  name: string;
  businessName: string;
  industry: string;
  email?: string;
  headline?: string;
  bio?: string;
  location?: string;
  website?: string;
  specialties: string[];
  visibility: "private" | "network";
  contactVisibility: "hidden" | "connections";
};

export type Connection = {
  id: string;
  requesterId: string;
  recipientId: string;
  otherUserId: string;
  otherName: string;
  otherBusinessName: string;
  status: "pending" | "accepted" | "declined" | "blocked";
  direction: "incoming" | "outgoing";
  updatedAt: string;
};

export type OwnerThread = {
  id: string;
  otherUserId: string;
  otherName: string;
  otherBusinessName: string;
  status: "active" | "blocked";
  updatedAt: string;
  messages?: OwnerMessage[];
};

export type OwnerMessage = { id: string; threadId: string; senderId: string; senderName: string; content: string; createdAt: string };

export type HiringJob = {
  id: string;
  organizationId: string;
  businessName: string;
  createdBy: string;
  title: string;
  description: string;
  location?: string;
  employmentType: "full_time" | "part_time" | "contract" | "internship" | "freelance";
  visibility: "network" | "private";
  status: "draft" | "open" | "paused" | "closed";
  createdAt: string;
  updatedAt: string;
};

export type Application = {
  id: string;
  jobId: string;
  candidateId: string;
  candidateName: string;
  candidateEmail: string;
  coverNote: string;
  status: string;
  createdAt: string;
  updatedAt: string;
};

export type HiringMessage = { id: string; applicationId: string; senderId: string; senderName: string; content: string; createdAt: string };

const id = (prefix: string) => `${prefix}_${crypto.randomUUID()}`;

const profileSelect = `
  SELECT u.id AS "userId", u.organization_id AS "organizationId", u.name, u.email,
    o.name AS "businessName", o.industry, p.headline, p.bio, p.location, p.website,
    COALESCE(p.specialties, '[]'::jsonb) AS specialties, COALESCE(p.visibility, 'private') AS visibility,
    COALESCE(p.contact_visibility, 'connections') AS "contactVisibility"
  FROM users u JOIN organizations o ON o.id = u.organization_id
  LEFT JOIN owner_profiles p ON p.user_id = u.id
`;

export async function getOwnerProfile(userId: string) {
  const result = await query<OwnerProfile>(`${profileSelect} WHERE u.id = $1 AND u.role = 'owner'`, [userId]);
  return result.rows[0] ?? null;
}

export async function saveOwnerProfile(userId: string, organizationId: string, input: Partial<OwnerProfile>) {
  const result = await query<OwnerProfile>(
    `INSERT INTO owner_profiles (user_id, organization_id, headline, bio, location, website, specialties, visibility, contact_visibility)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
     ON CONFLICT (user_id) DO UPDATE SET headline=EXCLUDED.headline, bio=EXCLUDED.bio, location=EXCLUDED.location, website=EXCLUDED.website, specialties=EXCLUDED.specialties, visibility=EXCLUDED.visibility, contact_visibility=EXCLUDED.contact_visibility, updated_at=NOW()
     RETURNING user_id AS "userId", organization_id AS "organizationId", headline, bio, location, website, specialties, visibility, contact_visibility AS "contactVisibility"`,
    [userId, organizationId, input.headline ?? null, input.bio ?? null, input.location ?? null, input.website ?? null, JSON.stringify(input.specialties ?? []), input.visibility ?? "private", input.contactVisibility ?? "connections"],
  );
  return result.rows[0];
}

export async function discoverOwners(userId: string, search?: string) {
  const term = search?.trim() ? `%${search.trim().replace(/[%_]/g, "\\$&")}%` : null;
  const result = await query<OwnerProfile>(`${profileSelect}
    WHERE u.id <> $1 AND u.role = 'owner' AND u.account_status = 'active' AND COALESCE(p.visibility, 'private') = 'network'
      AND NOT EXISTS (SELECT 1 FROM network_blocks b WHERE b.blocker_id = $1 AND b.blocked_id = u.id)
      AND NOT EXISTS (SELECT 1 FROM network_blocks b WHERE b.blocker_id = u.id AND b.blocked_id = $1)
      AND ($2::text IS NULL OR u.name ILIKE $2 OR o.name ILIKE $2 OR o.industry ILIKE $2 OR COALESCE(p.headline, '') ILIKE $2 OR COALESCE(p.location, '') ILIKE $2)
    ORDER BY p.updated_at DESC NULLS LAST, u.name ASC LIMIT 100`, [userId, term]);
  return result.rows.map((profile) => ({ ...profile, email: undefined }));
}

export async function listConnections(userId: string) {
  const result = await query<Connection>(`SELECT c.id, c.requester_id AS "requesterId", c.recipient_id AS "recipientId", CASE WHEN c.requester_id=$1 THEN c.recipient_id ELSE c.requester_id END AS "otherUserId", u.name AS "otherName", o.name AS "otherBusinessName", c.status, CASE WHEN c.recipient_id=$1 THEN 'incoming' ELSE 'outgoing' END AS direction, c.updated_at AS "updatedAt"
    FROM owner_connections c JOIN users u ON u.id = CASE WHEN c.requester_id=$1 THEN c.recipient_id ELSE c.requester_id END JOIN organizations o ON o.id=u.organization_id
    WHERE (c.requester_id=$1 OR c.recipient_id=$1) ORDER BY c.updated_at DESC`, [userId]);
  return result.rows;
}

export async function requestConnection(userId: string, recipientId: string) {
  if (userId === recipientId) throw new Error("You cannot connect with yourself.");
  const existing = await query<Connection>(`SELECT id, requester_id AS "requesterId", recipient_id AS "recipientId", status, updated_at AS "updatedAt" FROM owner_connections WHERE (requester_id=$1 AND recipient_id=$2) OR (requester_id=$2 AND recipient_id=$1) LIMIT 1`, [userId, recipientId]);
  if (existing.rows[0]) {
    if (existing.rows[0].status === "accepted") throw new Error("You are already connected with this owner.");
    if (existing.rows[0].requesterId === recipientId && existing.rows[0].status === "pending") throw new Error("This owner has already sent you a connection request.");
  }
  const result = await query<Connection>(
    `INSERT INTO owner_connections (id, requester_id, recipient_id) SELECT $1, $2, $3 WHERE EXISTS (SELECT 1 FROM users WHERE id=$3 AND role='owner' AND account_status='active')
     ON CONFLICT (requester_id, recipient_id) DO UPDATE SET status='pending', updated_at=NOW()
     RETURNING id, requester_id AS "requesterId", recipient_id AS "recipientId", status, updated_at AS "updatedAt"`, [id("conn"), userId, recipientId],
  );
  if (!result.rows[0]) throw new Error("That owner is not available for connection requests.");
  return result.rows[0];
}

export async function decideConnection(userId: string, connectionId: string, decision: "accepted" | "declined" | "blocked") {
  const result = await query<Connection>(`UPDATE owner_connections SET status=$1, updated_at=NOW() WHERE id=$2 AND recipient_id=$3 AND status='pending' RETURNING id, requester_id AS "requesterId", recipient_id AS "recipientId", status, updated_at AS "updatedAt"`, [decision, connectionId, userId]);
  return result.rows[0] ?? null;
}

export async function blockOwner(userId: string, blockedId: string) {
  await withTransaction(async (client) => {
    await client.query(`INSERT INTO network_blocks (blocker_id, blocked_id) VALUES ($1,$2) ON CONFLICT DO NOTHING`, [userId, blockedId]);
    await client.query(`UPDATE owner_connections SET status='blocked', updated_at=NOW() WHERE (requester_id=$1 AND recipient_id=$2) OR (requester_id=$2 AND recipient_id=$1)`, [userId, blockedId]);
    await client.query(`UPDATE owner_threads SET status='blocked', updated_at=NOW() WHERE id IN (SELECT tm1.thread_id FROM owner_thread_members tm1 JOIN owner_thread_members tm2 ON tm2.thread_id=tm1.thread_id WHERE tm1.user_id=$1 AND tm2.user_id=$2)`, [userId, blockedId]);
  });
}

export async function reportNetwork(input: { reporterId: string; reportedUserId?: string; reportedJobId?: string; reason: string; details: string }) {
  const result = await query(`INSERT INTO network_reports (id, reporter_id, reported_user_id, reported_job_id, reason, details) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id, status, created_at AS "createdAt"`, [id("report"), input.reporterId, input.reportedUserId ?? null, input.reportedJobId ?? null, input.reason, input.details]);
  return result.rows[0];
}

async function assertConnected(userId: string, otherUserId: string) {
  const result = await query<{ id: string }>(`SELECT c.id FROM owner_connections c WHERE c.status='accepted' AND ((c.requester_id=$1 AND c.recipient_id=$2) OR (c.requester_id=$2 AND c.recipient_id=$1)) AND NOT EXISTS (SELECT 1 FROM network_blocks b WHERE (b.blocker_id=$1 AND b.blocked_id=$2) OR (b.blocker_id=$2 AND b.blocked_id=$1))`, [userId, otherUserId]);
  if (!result.rows[0]) throw new Error("Connect with this owner before messaging.");
}

export async function listOwnerThreads(userId: string) {
  const result = await query<OwnerThread>(`SELECT t.id, t.status, t.updated_at AS "updatedAt", u.id AS "otherUserId", u.name AS "otherName", o.name AS "otherBusinessName"
    FROM owner_threads t JOIN owner_thread_members mine ON mine.thread_id=t.id AND mine.user_id=$1
    JOIN owner_thread_members other ON other.thread_id=t.id AND other.user_id<>$1 JOIN users u ON u.id=other.user_id JOIN organizations o ON o.id=u.organization_id
    ORDER BY t.updated_at DESC`, [userId]);
  return result.rows;
}

export async function listOwnerMessages(userId: string, threadId: string) {
  const result = await query<OwnerMessage>(`SELECT m.id, m.thread_id AS "threadId", m.sender_id AS "senderId", u.name AS "senderName", m.content, m.created_at AS "createdAt" FROM owner_messages m JOIN users u ON u.id=m.sender_id WHERE m.thread_id=$1 AND EXISTS (SELECT 1 FROM owner_thread_members tm WHERE tm.thread_id=m.thread_id AND tm.user_id=$2) ORDER BY m.created_at ASC`, [threadId, userId]);
  return result.rows;
}

export async function sendOwnerMessage(userId: string, otherUserId: string, content: string, threadId?: string) {
  await assertConnected(userId, otherUserId);
  const result = await withTransaction(async (client) => {
    let selectedThread = threadId;
    if (selectedThread) {
      const existing = await client.query<{ id: string }>(`SELECT t.id FROM owner_threads t JOIN owner_thread_members tm ON tm.thread_id=t.id WHERE t.id=$1 AND t.status='active' AND tm.user_id=$2 AND EXISTS (SELECT 1 FROM owner_thread_members other WHERE other.thread_id=t.id AND other.user_id=$3)`, [selectedThread, userId, otherUserId]);
      if (!existing.rows[0]) throw new Error("Conversation not found.");
    } else {
      const existing = await client.query<{ id: string }>(`SELECT t.id FROM owner_threads t JOIN owner_thread_members a ON a.thread_id=t.id AND a.user_id=$1 JOIN owner_thread_members b ON b.thread_id=t.id AND b.user_id=$2 WHERE t.status='active' LIMIT 1`, [userId, otherUserId]);
      selectedThread = existing.rows[0]?.id;
    }
    if (!selectedThread) {
      selectedThread = id("owner_thread");
      await client.query(`INSERT INTO owner_threads (id, created_by) VALUES ($1,$2)`, [selectedThread, userId]);
      await client.query(`INSERT INTO owner_thread_members (thread_id, user_id) VALUES ($1,$2),($1,$3)`, [selectedThread, userId, otherUserId]);
    }
    const message = await client.query<OwnerMessage>(`INSERT INTO owner_messages (id, thread_id, sender_id, content) VALUES ($1,$2,$3,$4) RETURNING id, thread_id AS "threadId", sender_id AS "senderId", $5::text AS "senderName", content, created_at AS "createdAt"`, [id("owner_msg"), selectedThread, userId, content, ""]);
    await client.query(`UPDATE owner_threads SET updated_at=NOW() WHERE id=$1`, [selectedThread]);
    return { threadId: selectedThread, message: message.rows[0] };
  });
  const sender = await query<{ name: string }>(`SELECT name FROM users WHERE id=$1`, [userId]);
  return { ...result, message: { ...result.message, senderName: sender.rows[0]?.name ?? "Owner" } };
}

export async function listJobs(userId: string, mine = false) {
  const result = await query<HiringJob>(`SELECT j.id, j.organization_id AS "organizationId", o.name AS "businessName", j.created_by AS "createdBy", j.title, j.description, j.location, j.employment_type AS "employmentType", j.visibility, j.status, j.created_at AS "createdAt", j.updated_at AS "updatedAt" FROM hiring_jobs j JOIN organizations o ON o.id=j.organization_id WHERE ${mine ? "j.organization_id = (SELECT organization_id FROM users WHERE id=$1)" : "j.status='open' AND j.visibility='network'"} ORDER BY j.updated_at DESC LIMIT 100`, [userId]);
  return result.rows;
}

export async function createJob(input: Omit<HiringJob, "id" | "businessName" | "createdAt" | "updatedAt" | "status"> & { status?: HiringJob["status"] }) {
  const result = await query<HiringJob>(`INSERT INTO hiring_jobs (id, organization_id, created_by, title, description, location, employment_type, visibility, status) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id, organization_id AS "organizationId", created_by AS "createdBy", title, description, location, employment_type AS "employmentType", visibility, status, created_at AS "createdAt", updated_at AS "updatedAt"`, [id("job"), input.organizationId, input.createdBy, input.title, input.description, input.location ?? null, input.employmentType, input.visibility, input.status ?? "open"]);
  return result.rows[0];
}

export async function updateJob(userId: string, jobId: string, status: HiringJob["status"]) {
  const result = await query<HiringJob>(`UPDATE hiring_jobs SET status=$1, updated_at=NOW() WHERE id=$2 AND organization_id=(SELECT organization_id FROM users WHERE id=$3) RETURNING id, organization_id AS "organizationId", created_by AS "createdBy", title, description, location, employment_type AS "employmentType", visibility, status, created_at AS "createdAt", updated_at AS "updatedAt"`, [status, jobId, userId]);
  return result.rows[0] ?? null;
}

export async function saveCandidateProfile(userId: string, input: { headline?: string; bio?: string; location?: string; skills: string[]; availability?: string; visibility: "private" | "network" }) {
  const result = await query(`INSERT INTO candidate_profiles (user_id, headline, bio, location, skills, availability, visibility) VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (user_id) DO UPDATE SET headline=EXCLUDED.headline, bio=EXCLUDED.bio, location=EXCLUDED.location, skills=EXCLUDED.skills, availability=EXCLUDED.availability, visibility=EXCLUDED.visibility, updated_at=NOW() RETURNING user_id AS "userId", headline, bio, location, skills, availability, visibility`, [userId, input.headline ?? null, input.bio ?? null, input.location ?? null, JSON.stringify(input.skills), input.availability ?? null, input.visibility]);
  return result.rows[0];
}

export async function applyToJob(candidateId: string, jobId: string, coverNote: string) {
  const result = await query<Application>(`INSERT INTO job_applications (id, job_id, candidate_id, cover_note) SELECT $1,$2,$3,$4 WHERE EXISTS (SELECT 1 FROM hiring_jobs WHERE id=$2 AND status='open') ON CONFLICT (job_id, candidate_id) DO UPDATE SET cover_note=EXCLUDED.cover_note, status='submitted', updated_at=NOW() RETURNING id, job_id AS "jobId", candidate_id AS "candidateId", cover_note AS "coverNote", status, created_at AS "createdAt", updated_at AS "updatedAt"`, [id("application"), jobId, candidateId, coverNote]);
  if (!result.rows[0]) throw new Error("This job is no longer accepting applications.");
  return result.rows[0];
}

export async function listApplications(userId: string, mine: boolean) {
  const predicate = mine ? "a.candidate_id=$1" : "j.organization_id=(SELECT organization_id FROM users WHERE id=$1)";
  const result = await query<Application>(`SELECT a.id, a.job_id AS "jobId", a.candidate_id AS "candidateId", u.name AS "candidateName", u.email AS "candidateEmail", a.cover_note AS "coverNote", a.status, a.created_at AS "createdAt", a.updated_at AS "updatedAt" FROM job_applications a JOIN users u ON u.id=a.candidate_id JOIN hiring_jobs j ON j.id=a.job_id WHERE ${predicate} ORDER BY a.updated_at DESC LIMIT 200`, [userId]);
  return result.rows;
}

export async function updateApplication(userId: string, applicationId: string, status: string) {
  const result = await query<Application>(`UPDATE job_applications a SET status=$1, updated_at=NOW() FROM hiring_jobs j WHERE a.id=$2 AND a.job_id=j.id AND j.organization_id=(SELECT organization_id FROM users WHERE id=$3) RETURNING a.id, a.job_id AS "jobId", a.candidate_id AS "candidateId", a.cover_note AS "coverNote", a.status, a.created_at AS "createdAt", a.updated_at AS "updatedAt"`, [status, applicationId, userId]);
  return result.rows[0] ?? null;
}

export async function scheduleInterview(userId: string, input: { applicationId: string; startsAt: string; endsAt?: string; location?: string; notes?: string }) {
  const result = await query(`INSERT INTO hiring_interviews (id, application_id, scheduled_by, starts_at, ends_at, location, notes) SELECT $1,$2,$3,$4,$5,$6,$7 WHERE EXISTS (SELECT 1 FROM job_applications a JOIN hiring_jobs j ON j.id=a.job_id WHERE a.id=$2 AND j.organization_id=(SELECT organization_id FROM users WHERE id=$3)) RETURNING id, application_id AS "applicationId", starts_at AS "startsAt", ends_at AS "endsAt", location, notes, status`, [id("interview"), input.applicationId, userId, input.startsAt, input.endsAt ?? null, input.location ?? null, input.notes ?? null]);
  if (!result.rows[0]) throw new Error("Application not found in your workspace.");
  return result.rows[0];
}

export async function listHiringMessages(userId: string, applicationId: string) {
  const result = await query<HiringMessage>(`SELECT m.id, m.application_id AS "applicationId", m.sender_id AS "senderId", u.name AS "senderName", m.content, m.created_at AS "createdAt"
    FROM hiring_messages m JOIN users u ON u.id=m.sender_id
    WHERE m.application_id=$1 AND (m.sender_id=$2 OR EXISTS (SELECT 1 FROM job_applications a JOIN hiring_jobs j ON j.id=a.job_id WHERE a.id=$1 AND j.organization_id=(SELECT organization_id FROM users WHERE id=$2)))
    ORDER BY m.created_at ASC`, [applicationId, userId]);
  return result.rows;
}

export async function sendHiringMessage(userId: string, applicationId: string, content: string) {
  const result = await query<HiringMessage>(`INSERT INTO hiring_messages (id, application_id, sender_id, content)
    SELECT $1,$2,$3,$4 WHERE EXISTS (
      SELECT 1 FROM job_applications a JOIN hiring_jobs j ON j.id=a.job_id
      WHERE a.id=$2 AND (a.candidate_id=$3 OR j.organization_id=(SELECT organization_id FROM users WHERE id=$3))
    ) RETURNING id, application_id AS "applicationId", sender_id AS "senderId", content, created_at AS "createdAt"`, [id("hiring_msg"), applicationId, userId, content]);
  if (!result.rows[0]) throw new Error("You are not part of this hiring conversation.");
  const sender = await query<{ name: string }>(`SELECT name FROM users WHERE id=$1`, [userId]);
  return { ...result.rows[0], senderName: sender.rows[0]?.name ?? "User" };
}
