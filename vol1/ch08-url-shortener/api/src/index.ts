// Chapter 8: URL shortener. One process serves both
//   - the management API under /api (create, list, stats, labs), and
//   - redirects: GET /{code} on the short domain.
import Fastify, { type FastifyReply } from "fastify";
import { Redis } from "ioredis";
import { randomBytes } from "node:crypto";
import os from "node:os";
import { pool, migrate, type LinkRow } from "./db.js";
import { checkAlias, checkUrl, CODE_RE } from "./validate.js";
import { counterCode, counterStats, hashCandidate, nextCounter, urlHash, type Strategy } from "./codes.js";

const NODE = process.env.NODE_NAME ?? os.hostname();
const PORT = Number(process.env.PORT ?? 8080);
const SHORT_BASE = (process.env.SHORT_BASE ?? "http://localhost:8080").replace(/\/$/, "");
// Hosts that count as "ours" so nobody shortens a short link.
const SHORT_HOSTS = [new URL(SHORT_BASE).host.toLowerCase(), ...(process.env.EXTRA_SHORT_HOSTS ?? "").split(",").filter(Boolean)];
// Where the lab sends real requests: through the edge, like a browser would.
const EDGE_URL = (process.env.EDGE_URL ?? SHORT_BASE).replace(/\/$/, "");
const CACHE_TTL = Number(process.env.CACHE_TTL_S ?? 3600);
const NEG_TTL = Number(process.env.NEGATIVE_TTL_S ?? 60);
const EDGE_MAX_AGE = Number(process.env.EDGE_MAX_AGE_S ?? 300);
const CREATE_LIMIT = Number(process.env.CREATE_LIMIT_PER_MIN ?? 60);

const redis = new Redis(process.env.REDIS_URL ?? "redis://localhost:6379", { maxRetriesPerRequest: 1 });
redis.on("error", () => {}); // reported per request instead

// Cluster-wide counters live in one Redis hash so every replica adds to the same numbers.
const bump = (field: string, by = 1) => redis.hincrby("stats", field, by).catch(() => 0);

const app = Fastify({ logger: { level: process.env.LOG_LEVEL ?? "warn" }, trustProxy: true });

app.addHook("onSend", async (_req, reply) => {
  reply.header("x-served-by", NODE);
});

app.get("/healthz", async () => "ok");

// ---------- create ----------
type CreateBody = {
  url?: unknown;
  alias?: unknown;
  strategy?: Strategy;
  redirect?: number;
  expires_in_s?: number;
  hash_length?: number;
  lab?: boolean;
};

class HttpError extends Error {
  constructor(public status: number, msg: string, public extra: object = {}) {
    super(msg);
  }
}

async function rateLimit(ip: string): Promise<void> {
  // Fixed window per minute; chapter 4 covers better algorithms.
  const key = `rl:create:${ip}:${Math.floor(Date.now() / 60000)}`;
  try {
    const n = await redis.incr(key);
    if (n === 1) await redis.expire(key, 70);
    if (n > CREATE_LIMIT) {
      await bump("rate_limited");
      throw new HttpError(429, `Tối đa ${CREATE_LIMIT} link mỗi phút`);
    }
  } catch (e) {
    if (e instanceof HttpError) throw e;
    // Redis down: let the request through rather than block every user.
  }
}

async function findReusable(hash: Buffer, redirect: number, strategy: string): Promise<LinkRow | null> {
  const r = await pool.query<LinkRow>(
    `SELECT code, url, strategy, redirect, created_at, expires_at, clicks::text
       FROM links WHERE url_hash = $1 AND redirect = $2 AND strategy = $3 AND dedup`,
    [hash, redirect, strategy],
  );
  return r.rows[0] ?? null;
}

async function insert(
  code: string, url: string, hash: Buffer, strategy: string, redirect: number,
  dedup: boolean, lab: boolean, expiresAt: Date | null,
): Promise<"ok" | "code_taken" | "duplicate"> {
  try {
    const r = await pool.query(
      `INSERT INTO links (code, url, url_hash, strategy, redirect, dedup, lab, expires_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT (code) DO NOTHING`,
      [code, url, hash, strategy, redirect, dedup, lab, expiresAt],
    );
    return r.rowCount === 1 ? "ok" : "code_taken";
  } catch (e: any) {
    // Another request inserted the same plain URL a moment ago.
    if (e?.code === "23505" && e?.constraint === "links_dedup") return "duplicate";
    throw e;
  }
}

app.post<{ Body: CreateBody }>("/api/links", async (req, reply) => {
  const b = req.body ?? {};
  try {
    if (!b.lab) await rateLimit(req.ip);
    const url = checkUrl(b.url, SHORT_HOSTS);
    const alias = checkAlias(b.alias);
    const redirect = b.redirect === 301 ? 301 : 302;
    const strategy: Strategy = b.strategy === "hash" ? "hash" : "counter";
    const ttl = Number(b.expires_in_s ?? 0);
    if (!Number.isFinite(ttl) || ttl < 0 || ttl > 365 * 86400) throw new HttpError(400, "Thời hạn không hợp lệ");
    const expiresAt = ttl > 0 ? new Date(Date.now() + ttl * 1000) : null;
    const hashLen = Math.min(10, Math.max(2, Number(b.hash_length ?? 7) | 0));
    const hash = urlHash(url);
    const lab = !!b.lab;

    // Aliases: the user picks the code. Taken means taken.
    if (alias) {
      const res = await insert(alias, url, hash, "alias", redirect, false, lab, expiresAt);
      if (res !== "ok") throw new HttpError(409, `Alias '${alias}' đã có người dùng`);
      await bump("created_alias");
      return reply.code(201).send(view({ code: alias, url, strategy: "alias", redirect, expires_at: expiresAt }, { reused: false, attempts: 1 }));
    }

    // Plain links with no expiry can be shared: same URL, same code.
    const dedup = !expiresAt && !lab;
    if (dedup) {
      const found = await findReusable(hash, redirect, strategy);
      if (found) {
        await bump("reused");
        return reply.send(view(found, { reused: true, attempts: 0 }));
      }
    }

    let attempts = 0;
    for (;;) {
      attempts++;
      if (attempts > 50) throw new HttpError(503, "Không tìm được mã trống sau 50 lần thử, hãy tăng độ dài mã");
      const code = strategy === "counter" ? counterCode(await nextCounter()) : hashCandidate(url, attempts - 1, hashLen);
      const res = await insert(code, url, hash, strategy, redirect, dedup, lab, expiresAt);
      if (res === "ok") {
        await bump(`created_${strategy}`);
        if (attempts > 1) await bump("hash_collisions", attempts - 1);
        // The code may have been looked up (and cached as missing) before it existed.
        await redis.del(`l:${code}`).catch(() => {});
        return reply.code(201).send(view({ code, url, strategy, redirect, expires_at: expiresAt }, { reused: false, attempts }));
      }
      if (res === "duplicate") {
        const found = await findReusable(hash, redirect, strategy);
        if (found) return reply.send(view(found, { reused: true, attempts }));
      }
      // "code_taken": with hash, another URL already owns this code (a collision), so the
      // loop tries the next salted hash. With counter it cannot happen unless an alias
      // took the code first; the loop simply takes the next number.
    }
  } catch (e) {
    return sendError(reply, e);
  }
});

function view(l: { code: string; url: string; strategy: string; redirect: number; expires_at: Date | null; created_at?: Date; clicks?: string }, extra: object = {}) {
  return {
    code: l.code,
    short_url: `${SHORT_BASE}/${l.code}`,
    url: l.url,
    strategy: l.strategy,
    redirect: l.redirect,
    expires_at: l.expires_at,
    created_at: l.created_at ?? new Date(),
    clicks: Number(l.clicks ?? 0),
    ...extra,
  };
}

function sendError(reply: FastifyReply, e: unknown) {
  if (e instanceof HttpError) return reply.code(e.status).send({ error: e.message, ...e.extra });
  if (e instanceof Error && !(e as any).code) return reply.code(400).send({ error: e.message });
  reply.log.error(e);
  return reply.code(500).send({ error: "Lỗi máy chủ" });
}

// ---------- read ----------
app.get<{ Querystring: { limit?: string } }>("/api/links", async (req) => {
  const limit = Math.min(100, Math.max(1, Number(req.query.limit ?? 20)));
  const r = await pool.query<LinkRow>(
    `SELECT code, url, strategy, redirect, created_at, expires_at, clicks::text
       FROM links WHERE NOT lab ORDER BY created_at DESC LIMIT $1`,
    [limit],
  );
  return r.rows.map((l) => view(l));
});

app.get<{ Params: { code: string } }>("/api/links/:code/stats", async (req, reply) => {
  const { code } = req.params;
  const l = await pool.query<LinkRow>(
    "SELECT code, url, strategy, redirect, created_at, expires_at, clicks::text FROM links WHERE code = $1",
    [code],
  );
  if (!l.rows[0]) return reply.code(404).send({ error: "Không có link này" });
  const perMinute = await pool.query<{ minute: Date; n: string }>(
    `SELECT minute, n::text FROM click_minute
      WHERE code = $1 AND minute > now() - interval '60 minutes' ORDER BY minute`,
    [code],
  );
  const refs = await pool.query<{ referrer: string; n: string }>(
    "SELECT referrer, n::text FROM click_referrer WHERE code = $1 ORDER BY n DESC LIMIT 5",
    [code],
  );
  // Clicks still waiting in the stream have not been counted yet.
  const pendingInStream = await redis.xlen("clicks").catch(() => null);
  return {
    ...view(l.rows[0]),
    per_minute: perMinute.rows.map((r) => ({ minute: r.minute, n: Number(r.n) })),
    referrers: refs.rows.map((r) => ({ referrer: r.referrer, n: Number(r.n) })),
    stream_length: pendingInStream,
  };
});

app.delete<{ Params: { code: string } }>("/api/links/:code", async (req, reply) => {
  const r = await pool.query("DELETE FROM links WHERE code = $1", [req.params.code]);
  // Drop the cached copy too, or the link keeps redirecting for up to CACHE_TTL.
  await redis.del(`l:${req.params.code}`).catch(() => {});
  return r.rowCount ? reply.code(204).send() : reply.code(404).send({ error: "Không có link này" });
});

app.get("/api/stats", async () => {
  const s = await redis.hgetall("stats").catch(() => ({}) as Record<string, string>);
  const nums = Object.fromEntries(Object.entries(s).map(([k, v]) => [k, Number(v)]));
  const total = await pool.query<{ n: string; clicks: string }>(
    "SELECT count(*)::text AS n, coalesce(sum(clicks),0)::text AS clicks FROM links",
  );
  const pending = await redis.xinfo("GROUPS", "clicks").catch(() => []) as any[];
  const group = pending.find((g: any[]) => g[1] === "agg");
  return {
    node: NODE,
    counters: nums,
    links: Number(total.rows[0].n),
    counted_clicks: Number(total.rows[0].clicks),
    stream_length: await redis.xlen("clicks").catch(() => null),
    stream_lag: group ? Number(group[group.indexOf("lag") + 1] ?? 0) : null,
    counter_blocks_this_replica: counterStats.blocks,
    settings: { cache_ttl_s: CACHE_TTL, negative_ttl_s: NEG_TTL, edge_max_age_s: EDGE_MAX_AGE, create_limit_per_min: CREATE_LIMIT },
  };
});

// ---------- redirect ----------
type Cached = { u: string; r: number; e: number | null };

async function lookup(code: string): Promise<{ link: Cached | null; source: "hit" | "miss" | "negative" | "nocache" }> {
  let cached: string | null = null;
  let redisOk = true;
  try {
    cached = await redis.get(`l:${code}`);
  } catch {
    redisOk = false;
  }
  if (cached === "-") return { link: null, source: "negative" };
  if (cached) return { link: JSON.parse(cached) as Cached, source: "hit" };

  await bump("db_lookups");
  const r = await pool.query<{ url: string; redirect: number; expires_at: Date | null }>(
    "SELECT url, redirect, expires_at FROM links WHERE code = $1",
    [code],
  );
  const row = r.rows[0];
  if (!row) {
    // Remember misses briefly so a scan of random codes can't hammer the DB.
    if (redisOk) await redis.set(`l:${code}`, "-", "EX", NEG_TTL).catch(() => {});
    return { link: null, source: redisOk ? "miss" : "nocache" };
  }
  const link: Cached = { u: row.url, r: row.redirect, e: row.expires_at ? row.expires_at.getTime() : null };
  if (redisOk) {
    const ttl = link.e ? Math.max(1, Math.min(CACHE_TTL, Math.floor((link.e - Date.now()) / 1000))) : CACHE_TTL;
    await redis.set(`l:${code}`, JSON.stringify(link), "EX", ttl).catch(() => {});
  }
  return { link, source: redisOk ? "miss" : "nocache" };
}

app.get<{ Params: { code: string } }>("/:code", async (req, reply) => {
  const { code } = req.params;
  if (!CODE_RE.test(code)) return reply.code(404).type("text/plain; charset=utf-8").send("Không có link này\n");
  const { link, source } = await lookup(code);
  reply.header("x-cache", source);
  await bump(`cache_${source}`);
  if (!link) {
    reply.header("cache-control", `public, max-age=${NEG_TTL}`);
    return reply.code(404).type("text/plain; charset=utf-8").send("Không có link này\n");
  }
  if (link.e && link.e <= Date.now()) {
    reply.header("cache-control", "no-store");
    return reply.code(410).type("text/plain; charset=utf-8").send("Link đã hết hạn\n");
  }
  // Every redirect that reaches us becomes one event; a worker counts them later.
  redis
    .xadd("clicks", "MAXLEN", "~", "1000000", "*",
      "code", code,
      "ts", String(Date.now()),
      "ref", refHost(req.headers.referer),
      "ua", String(req.headers["user-agent"] ?? "").slice(0, 120))
    .catch(() => bump("clicks_dropped"));
  await bump("redirects");

  if (link.r === 301) {
    // Permanent: browsers and the edge may keep it, so later clicks never reach us.
    const maxAge = link.e ? Math.max(0, Math.min(EDGE_MAX_AGE, Math.floor((link.e - Date.now()) / 1000))) : EDGE_MAX_AGE;
    reply.header("cache-control", `public, max-age=${maxAge}`);
  } else {
    // Temporary: nobody may cache it, so every click is seen and counted.
    reply.header("cache-control", "private, no-store");
  }
  return reply.code(link.r).header("location", link.u).send();
});

function refHost(ref: string | string[] | undefined): string {
  if (!ref || Array.isArray(ref)) return "(trực tiếp)";
  try {
    return new URL(ref).host || "(trực tiếp)";
  } catch {
    return "(khác)";
  }
}

// ---------- labs ----------
// Sends real requests to the short domain through the edge and reports what came back.
app.post<{ Body: { code?: string; n?: number } }>("/api/lab/hit", async (req, reply) => {
  const code = String(req.body?.code ?? "");
  const n = Math.min(500, Math.max(1, Number(req.body?.n ?? 50)));
  if (!CODE_RE.test(code)) return reply.code(400).send({ error: "Mã không hợp lệ" });
  const tally = { status: {} as Record<string, number>, app_cache: {} as Record<string, number>, edge_cache: {} as Record<string, number>, served_by: {} as Record<string, number> };
  const times: number[] = [];
  const add = (m: Record<string, number>, k: string | null) => { const key = k ?? "(không có)"; m[key] = (m[key] ?? 0) + 1; };
  for (let i = 0; i < n; i++) {
    const t = performance.now();
    try {
      const res = await fetch(`${EDGE_URL}/${code}`, { redirect: "manual", headers: { referer: "https://lab.example/" } });
      await res.arrayBuffer();
      times.push(performance.now() - t);
      add(tally.status, String(res.status));
      add(tally.app_cache, res.headers.get("x-cache"));
      add(tally.edge_cache, res.headers.get("x-edge-cache"));
      add(tally.served_by, res.headers.get("x-served-by"));
    } catch {
      add(tally.status, "lỗi mạng");
    }
  }
  times.sort((a, b) => a - b);
  const pct = (p: number) => (times.length ? +times[Math.min(times.length - 1, Math.floor(p * times.length))].toFixed(2) : null);
  return { n, ...tally, ms: { p50: pct(0.5), p95: pct(0.95), max: pct(1) } };
});

// Creates many random links with the hash strategy and a short code length to show collisions.
app.post<{ Body: { n?: number; hash_length?: number } }>("/api/lab/collisions", async (req) => {
  const n = Math.min(2000, Math.max(1, Number(req.body?.n ?? 300)));
  const len = Math.min(10, Math.max(2, Number(req.body?.hash_length ?? 2)));
  const histogram: Record<string, number> = {};
  let failed = 0;
  const started = performance.now();
  for (let i = 0; i < n; i++) {
    const url = `https://lab.example/${randomBytes(6).toString("hex")}`;
    const res = await app.inject({ method: "POST", url: "/api/links", payload: { url, strategy: "hash", hash_length: len, lab: true } });
    const body = res.json() as { attempts?: number };
    if (res.statusCode !== 201) { failed++; continue; }
    const k = String(body.attempts);
    histogram[k] = (histogram[k] ?? 0) + 1;
  }
  const space = 62 ** len;
  const used = await pool.query<{ n: string }>("SELECT count(*)::text AS n FROM links WHERE length(code) = $1 AND strategy = 'hash'", [len]);
  return { n, hash_length: len, space, used: Number(used.rows[0].n), attempts_histogram: histogram, failed, ms: Math.round(performance.now() - started) };
});

app.post("/api/reset", async () => {
  await pool.query("TRUNCATE links, click_minute, click_referrer");
  await redis.del("stats", "clicks").catch(() => {});
  // Leave the consumer group in place: recreate the stream with it.
  await redis.xgroup("CREATE", "clicks", "agg", "$", "MKSTREAM").catch(() => {});
  const keys = await redis.keys("l:*").catch(() => [] as string[]);
  if (keys.length) await redis.del(...keys).catch(() => {});
  return { ok: true };
});

// ---------- start ----------
async function start() {
  for (;;) {
    try {
      await migrate();
      break;
    } catch (e) {
      console.error(`[${NODE}] waiting for postgres: ${(e as Error).message}`);
      await new Promise((r) => setTimeout(r, 2000));
    }
  }
  await redis.xgroup("CREATE", "clicks", "agg", "$", "MKSTREAM").catch(() => {});
  await app.listen({ host: process.env.HOST ?? "0.0.0.0", port: PORT });
  console.log(`[${NODE}] listening on ${PORT}, short links at ${SHORT_BASE}`);
}

for (const sig of ["SIGINT", "SIGTERM"] as const) {
  process.on(sig, async () => {
    await app.close().catch(() => {});
    await pool.end().catch(() => {});
    redis.disconnect();
    process.exit(0);
  });
}

start();
