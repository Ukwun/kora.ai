import { randomUUID } from "node:crypto";
import { postgresEnabled, query, withTransaction } from "@/lib/db";

type StoredResponse = { status: number; body: unknown };

/** Claim a provider event exactly once. The unique key is scoped by provider/event type. */
export async function claimIdempotencyKey(scope: string, key: string): Promise<StoredResponse | null> {
  if (!postgresEnabled) return null;
  return withTransaction(async (client) => {
    await client.query("DELETE FROM idempotency_keys WHERE expires_at < NOW()");
    const inserted = await client.query<{ response: StoredResponse | null }>(
      `INSERT INTO idempotency_keys (key, scope) VALUES ($1, $2)
       ON CONFLICT (key) DO NOTHING RETURNING response`,
      [`${scope}:${key}`, scope],
    );
    if (inserted.rowCount) return null;
    const existing = await client.query<{ response: StoredResponse | null }>("SELECT response FROM idempotency_keys WHERE key=$1", [`${scope}:${key}`]);
    return existing.rows[0]?.response ?? { status: 200, body: { received: true, duplicate: true } };
  });
}

export async function completeIdempotencyKey(scope: string, key: string, response: StoredResponse) {
  if (!postgresEnabled) return;
  await query("UPDATE idempotency_keys SET response=$2, expires_at=NOW()+INTERVAL '7 days' WHERE key=$1", [`${scope}:${key}`, JSON.stringify(response)]);
}

export async function releaseIdempotencyKey(scope: string, key: string) {
  if (!postgresEnabled) return;
  await query("DELETE FROM idempotency_keys WHERE key=$1 AND response IS NULL", [`${scope}:${key}`]);
}

export function newIdempotencyKey(prefix = "job") {
  return `${prefix}_${randomUUID()}`;
}
