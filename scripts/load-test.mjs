const baseUrl = process.env.BASE_URL ?? "http://localhost:3000";
function positiveInteger(value, fallback, name) {
  if (value === undefined) return fallback;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1) throw new Error(`${name} must be a positive integer.`);
  return parsed;
}

const concurrency = positiveInteger(process.env.CONCURRENCY, 10, "CONCURRENCY");
const requestsPerWorker = positiveInteger(process.env.REQUESTS_PER_WORKER, 10, "REQUESTS_PER_WORKER");
const paths = (process.env.LOAD_PATHS ?? "/api/health").split(",").map((path) => path.trim()).filter(Boolean);
let requestCases = paths.map((path) => ({ method: "GET", path }));
if (process.env.LOAD_REQUESTS) {
  try {
    const parsed = JSON.parse(process.env.LOAD_REQUESTS);
    if (!Array.isArray(parsed) || parsed.length === 0) throw new Error("must be a non-empty JSON array");
    requestCases = parsed.map((entry) => {
      if (!entry || typeof entry.path !== "string" || !entry.path.startsWith("/")) throw new Error("each request needs a path beginning with /");
      return { method: String(entry.method ?? "GET").toUpperCase(), path: entry.path, body: entry.body, headers: entry.headers ?? {} };
    });
  } catch (error) {
    throw new Error(`LOAD_REQUESTS must be valid JSON request cases: ${error instanceof Error ? error.message : String(error)}`);
  }
}
const email = process.env.LOAD_TEST_EMAIL;
const password = process.env.LOAD_TEST_PASSWORD;
const timeoutMs = positiveInteger(process.env.LOAD_REQUEST_TIMEOUT_MS, 15_000, "LOAD_REQUEST_TIMEOUT_MS");
const started = Date.now();
let failures = 0;
let cookie = "";
const latencies = [];
const statusCounts = {};

if (Boolean(email) !== Boolean(password)) {
  throw new Error("Set both LOAD_TEST_EMAIL and LOAD_TEST_PASSWORD to run authenticated load tests.");
}
if (requestCases.length === 0) throw new Error("Set LOAD_PATHS or LOAD_REQUESTS to at least one request case.");

if (email && password) {
  const response = await fetch(`${baseUrl}/api/auth/signin`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, password }),
    redirect: "manual",
  });
  if (!response.ok) throw new Error(`Load-test sign-in failed with HTTP ${response.status}.`);
  const setCookie = response.headers.get("set-cookie");
  if (!setCookie) throw new Error("Load-test sign-in did not issue a session cookie.");
  cookie = setCookie.split(";")[0];
}

await Promise.all(Array.from({ length: concurrency }, async () => {
  for (let index = 0; index < requestsPerWorker; index += 1) {
    try {
      const requestCase = requestCases[index % requestCases.length];
      const requestStarted = Date.now();
      const headers = { ...(requestCase.body === undefined ? {} : { "content-type": "application/json" }), ...(requestCase.headers ?? {}), ...(cookie ? { cookie } : {}) };
      const response = await fetch(new URL(requestCase.path, baseUrl), {
        method: requestCase.method,
        headers,
        body: requestCase.body === undefined ? undefined : JSON.stringify(requestCase.body),
        signal: AbortSignal.timeout(timeoutMs),
      });
      latencies.push(Date.now() - requestStarted);
      statusCounts[response.status] = (statusCounts[response.status] ?? 0) + 1;
      await response.body?.cancel();
      if (!response.ok) failures += 1;
    } catch {
      failures += 1;
    }
  }
}));

const total = concurrency * requestsPerWorker;
latencies.sort((left, right) => left - right);
const percentile = (fraction) => latencies.length
  ? latencies[Math.min(Math.ceil(latencies.length * fraction) - 1, latencies.length - 1)]
  : null;
console.log(JSON.stringify({
  baseUrl,
  requests: requestCases,
  authenticated: Boolean(cookie),
  concurrency,
  total,
  failures,
  durationMs: Date.now() - started,
  requestsPerSecond: Math.round(total / Math.max((Date.now() - started) / 1000, 0.001)),
  statusCounts,
  latencyMs: { p50: percentile(0.5), p95: percentile(0.95), max: latencies.at(-1) ?? null },
  timeoutMs,
}, null, 2));
if (failures > 0) process.exitCode = 1;
