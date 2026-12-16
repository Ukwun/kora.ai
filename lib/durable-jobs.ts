import { randomUUID } from "node:crypto";
import { postgresEnabled, query, withTransaction } from "@/lib/db";

export type DurableJob = {
  id: string;
  queue: string;
  jobType: string;
  payload: Record<string, unknown>;
  status: "queued" | "processing" | "completed" | "failed" | "dead_letter";
  attempts: number;
  availableAt: string;
  lastError?: string;
};

export async function enqueueJob(queue: string, jobType: string, payload: Record<string, unknown>) {
  if (!postgresEnabled) throw new Error("Durable jobs require PostgreSQL in production.");
  const id = `job_${randomUUID()}`;
  await query("INSERT INTO durable_jobs (id, queue, job_type, payload) VALUES ($1,$2,$3,$4)", [id, queue, jobType, JSON.stringify(payload)]);
  return id;
}

export async function claimJobs(queue: string, workerId: string, limit = 10) {
  if (!postgresEnabled) return [] as DurableJob[];
  return withTransaction(async (client) => {
    const result = await client.query<DurableJob>(`WITH candidates AS (
      SELECT id FROM durable_jobs
      WHERE queue=$1 AND status IN ('queued','failed') AND available_at <= NOW() AND attempts < 3
      ORDER BY created_at ASC FOR UPDATE SKIP LOCKED LIMIT $2
    ) UPDATE durable_jobs j SET status='processing', attempts=j.attempts+1, locked_at=NOW(), locked_by=$3, updated_at=NOW()
      FROM candidates WHERE j.id=candidates.id
      RETURNING j.id, j.queue, j.job_type AS "jobType", j.payload, j.status, j.attempts, j.available_at AS "availableAt", j.last_error AS "lastError"`, [queue, Math.min(Math.max(limit, 1), 50), workerId]);
    return result.rows;
  });
}

export async function completeJob(id: string, workerId: string) {
  if (!postgresEnabled) return;
  await query("UPDATE durable_jobs SET status='completed', completed_at=NOW(), updated_at=NOW() WHERE id=$1 AND status='processing' AND locked_by=$2", [id, workerId]);
}

export async function failJob(id: string, workerId: string, error: string) {
  if (!postgresEnabled) return;
  await query(`UPDATE durable_jobs SET status=CASE WHEN attempts >= 3 THEN 'dead_letter' ELSE 'failed' END,
    last_error=$3, available_at=NOW()+INTERVAL '1 minute', updated_at=NOW()
    WHERE id=$1 AND status='processing' AND locked_by=$2`, [id, workerId, error.slice(0, 1000)]);
}
