import pg from "pg";

const connectionString = process.env.BACKUP_RESTORE_DATABASE_URL;
if (!connectionString) throw new Error("BACKUP_RESTORE_DATABASE_URL is required; point it at a provider-restored staging database.");
const url = new URL(connectionString);
for (const key of ["sslmode", "sslrootcert", "sslcert", "sslkey", "sslpassword"]) url.searchParams.delete(key);
const ca = process.env.DATABASE_CA_CERT?.replace(/\\n/g, "\n");
const pool = new pg.Pool({
  connectionString: url.toString(),
  ssl: process.env.DATABASE_SSL === "false" ? false : ca ? { rejectUnauthorized: true, ca } : { rejectUnauthorized: true },
  max: 1,
  connectionTimeoutMillis: 10_000,
  idleTimeoutMillis: 10_000,
});

try {
  const schema = await pool.query("SELECT version, checksum FROM schema_migrations ORDER BY version");
  const tables = await pool.query(`SELECT table_name FROM information_schema.tables WHERE table_schema='public' AND table_name = ANY($1::text[])`, [["organizations", "users", "customers", "whatsapp_messages", "whatsapp_consents"]]);
  const expected = ["organizations", "users", "customers", "whatsapp_messages", "whatsapp_consents"];
  const present = new Set(tables.rows.map((row) => row.table_name));
  const missing = expected.filter((table) => !present.has(table));
  if (missing.length) throw new Error(`Restored database is missing required tables: ${missing.join(", ")}`);
  const counts = await Promise.all(expected.map(async (table) => {
    const result = await pool.query(`SELECT COUNT(*)::integer AS count FROM "${table}"`);
    return [table, result.rows[0].count];
  }));
  console.log(JSON.stringify({ verified: true, migrationCount: schema.rowCount, tables: Object.fromEntries(counts) }, null, 2));
} finally {
  await pool.end();
}
