import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from "fastify";
import { createHash } from "node:crypto";
import { Readable } from "node:stream";
import { config, SCHEMES, type Durability } from "./config.js";
import { shardName, suspects, type ReadReport } from "./chunks.js";
import { init, pool } from "./db.js";
import { shardSize } from "./erasure.js";
import { admin, nodes, pollHealth } from "./nodes.js";
import {
  abortUpload, completeUpload, createBucket, deleteObject, findObject, getBucket, HttpError,
  listObjects, listVersions, putObject, putPart, readRange, startUpload,
} from "./objects.js";
import { checkPresign, presign } from "./presign.js";
import { lastRun, runGc, scrub, startLoops, sweepOrphans } from "./repair.js";

const app = Fastify({ logger: { level: process.env.LOG_LEVEL ?? "warn" } });

app.setErrorHandler((err: Error & { statusCode?: number }, _req, reply) => {
  const status = err instanceof HttpError ? err.status : err.statusCode ?? 500;
  if (status >= 500) app.log.error(err);
  reply.code(status).send({ error: err.message });
});

// Everything under /api needs the access key. Presigned links (/p/...) carry
// their own proof instead.
app.addHook("onRequest", async (req, reply) => {
  if (!req.url.startsWith("/api/") || req.url === "/api/healthz") return;
  if (req.headers["x-access-key"] !== config.accessKey) {
    reply.code(401).send({ error: "thiếu hoặc sai x-access-key" });
  }
});

app.get("/api/healthz", async () => ({ ok: true, nodes_up: nodes.filter((n) => n.healthy).length }));

// --- buckets --------------------------------------------------------------
app.get("/api/buckets", async () => {
  const r = await pool.query(
    `SELECT b.name, b.versioning, b.durability, b.created_at,
       COUNT(o.id) FILTER (WHERE o.is_latest AND NOT o.delete_marker)::int AS objects,
       COALESCE(SUM(o.size) FILTER (WHERE o.is_latest AND NOT o.delete_marker), 0)::bigint AS bytes,
       COUNT(o.id)::int AS versions
     FROM buckets b LEFT JOIN objects o ON o.bucket_id = b.id GROUP BY b.id ORDER BY b.name`);
  return r.rows.map((x) => ({ ...x, bytes: Number(x.bytes) }));
});

app.post<{ Body: { name: string; versioning?: boolean; durability?: Durability } }>("/api/buckets", async (req, reply) => {
  const { name, versioning = false, durability = "replica3" } = req.body ?? ({} as never);
  reply.code(201);
  return createBucket(name, versioning, durability);
});

app.patch<{ Params: { name: string }; Body: { versioning: boolean } }>("/api/buckets/:name", async (req) => {
  const b = await getBucket(req.params.name);
  // Like the real thing, versioning can be turned on or paused, and old
  // versions stay until deleted.
  await pool.query("UPDATE buckets SET versioning = $2 WHERE id = $1", [b.id, !!req.body?.versioning]);
  return { ...b, versioning: !!req.body?.versioning };
});

app.delete<{ Params: { name: string } }>("/api/buckets/:name", async (req) => {
  const b = await getBucket(req.params.name);
  const r = await pool.query("SELECT 1 FROM objects WHERE bucket_id = $1 LIMIT 1", [b.id]);
  if (r.rowCount) throw new HttpError(409, "bucket còn đối tượng (kể cả phiên bản cũ), xóa hết trước");
  await pool.query("DELETE FROM uploads WHERE bucket_id = $1", [b.id]);
  await pool.query("DELETE FROM buckets WHERE id = $1", [b.id]);
  return { deleted: b.name };
});

app.get<{ Params: { name: string }; Querystring: { prefix?: string; delimiter?: string; after?: string; limit?: string } }>(
  "/api/buckets/:name/objects", async (req) => {
    const q = req.query;
    return listObjects(req.params.name, q.prefix ?? "", q.delimiter ?? "", q.after ?? "", Number(q.limit ?? 100));
  });

app.get<{ Params: { name: string; "*": string } }>("/api/buckets/:name/versions/*", async (req) =>
  listVersions(req.params.name, req.params["*"]));

app.post<{ Params: { name: string; "*": string }; Body: { expires_in?: number } }>(
  "/api/buckets/:name/presign/*", async (req) => {
    await findObject(req.params.name, req.params["*"]);
    return presign(req.params.name, req.params["*"], Number(req.body?.expires_in ?? 900));
  });

app.post<{ Params: { id: string }; Body: { parts: number[] } }>("/api/uploads/:id/complete", async (req) =>
  completeUpload(req.params.id, req.body?.parts ?? []));
app.delete<{ Params: { id: string } }>("/api/uploads/:id", async (req) => abortUpload(req.params.id));

// --- reading ----------------------------------------------------------------
function parseRange(h: string | undefined, size: number): [number, number] | null | "bad" {
  if (!h) return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(h.trim());
  if (!m || (m[1] === "" && m[2] === "")) return "bad";
  let start: number, end: number;
  if (m[1] === "") { start = Math.max(0, size - Number(m[2])); end = size - 1; }
  else { start = Number(m[1]); end = m[2] === "" ? size - 1 : Math.min(Number(m[2]), size - 1); }
  if (start > end || start >= size) return "bad";
  return [start, end];
}

async function sendObject(req: FastifyRequest, reply: FastifyReply, bucket: string, key: string, versionId?: string) {
  const { obj, chunks } = await findObject(bucket, key, versionId);
  const size = Number(obj.size);
  reply.header("etag", `"${obj.etag}"`).header("accept-ranges", "bytes")
    .header("x-version-id", obj.version_id).header("last-modified", new Date(obj.created_at).toUTCString())
    .type(obj.content_type);
  if (req.headers["if-none-match"] === `"${obj.etag}"`) return reply.code(304).send();
  const range = parseRange(req.headers.range, size);
  if (range === "bad") return reply.code(416).header("content-range", `bytes */${size}`).send();
  const [start, end] = range ?? [0, size - 1];
  if (range) reply.code(206).header("content-range", `bytes ${start}-${end}/${size}`);
  reply.header("content-length", size === 0 ? 0 : end - start + 1);
  // An empty stream keeps the length we set; an empty send() would reset it to 0.
  if (req.method === "HEAD" || size === 0) return reply.send(Readable.from([]));
  return reply.send(Readable.from(readRange(chunks, obj.durability, start, end)));
}

// --- raw bodies --------------------------------------------------------------
// Object bytes are never parsed or buffered whole: the request stream goes
// straight into the chunker, so a 2 GB upload needs only a few MB of memory.
async function rawRoutes(r: FastifyInstance) {
  r.removeAllContentTypeParsers();
  r.addContentTypeParser("*", (_req, _payload, done) => done(null));

  r.put<{ Params: { name: string; "*": string } }>("/api/buckets/:name/objects/*", async (req, reply) => {
    const res = await putObject(req.params.name, req.params["*"], req.raw,
      req.headers["content-type"] ?? "application/octet-stream");
    reply.header("etag", `"${res.etag}"`).header("x-version-id", res.version_id);
    return res;
  });

  r.put<{ Params: { id: string; n: string } }>("/api/uploads/:id/parts/:n", async (req) =>
    putPart(req.params.id, Number(req.params.n), req.raw));

  r.post<{ Params: { name: string; "*": string } }>("/api/buckets/:name/uploads/*", async (req) =>
    startUpload(req.params.name, req.params["*"], req.headers["x-object-content-type"]?.toString() ?? "application/octet-stream"));
}
app.register(rawRoutes);

// Fastify answers HEAD from this GET route by itself; sendObject stops before reading chunks.
app.get<{ Params: { name: string; "*": string }; Querystring: { versionId?: string } }>(
  "/api/buckets/:name/objects/*", (req, reply) => sendObject(req, reply, req.params.name, req.params["*"], req.query.versionId));

app.delete<{ Params: { name: string; "*": string }; Querystring: { versionId?: string } }>(
  "/api/buckets/:name/objects/*", async (req) => deleteObject(req.params.name, req.params["*"], req.query.versionId));

// Public read through a presigned link.
app.get<{ Params: { bucket: string; "*": string }; Querystring: { exp?: string; sig?: string } }>(
  "/p/:bucket/*", async (req, reply) => {
    const v = checkPresign(req.params.bucket, req.params["*"], req.query.exp ?? "", req.query.sig ?? "");
    if (v !== "ok") return reply.code(403).send({ error: v === "expired" ? "liên kết đã hết hạn" : "chữ ký không đúng" });
    return sendObject(req, reply, req.params.bucket, req.params["*"]);
  });

// --- lab: what the cluster is doing, and ways to break it ---------------------
app.get("/api/lab/cluster", async () => {
  const gc = await pool.query("SELECT COUNT(*)::int AS n FROM gc_queue");
  const missing = await pool.query("SELECT COUNT(*)::int AS n FROM chunks WHERE '' = ANY(placement)");
  return {
    nodes: nodes.map((n) => ({ id: n.id, healthy: n.healthy, last_ok: new Date(n.lastOk).toISOString(), stats: n.stats ?? null })),
    gc_queue: gc.rows[0].n, chunks_missing_a_copy: missing.rows[0].n, suspects: suspects.size, last_run: lastRun,
  };
});

app.post<{ Params: { id: string }; Body: { on: boolean } }>("/api/lab/nodes/:id/fail", async (req) => {
  const res = await admin(req.params.id, "/admin/fail", { on: !!req.body?.on });
  await pollHealth();
  return res.body;
});

// Flip a byte inside one stored copy, to show that a read notices and that
// the scrubber puts it right.
app.post<{ Body: { bucket: string; key: string; copy?: number } }>("/api/lab/corrupt", async (req) => {
  const { obj, chunks } = await findObject(req.body.bucket, req.body.key);
  const ch = chunks[0];
  if (!ch) throw new HttpError(400, "đối tượng rỗng");
  const i = Math.min(req.body.copy ?? 0, ch.placement.length - 1);
  const node = ch.placement[i];
  const shard = shardName(ch.chunk_id, obj.durability, i);
  const res = await admin(node, `/admin/corrupt/${encodeURIComponent(shard)}`);
  return { node, shard, ...(res.body as object) };
});

// Read a whole object and say which copies were used, which failed and why.
app.get<{ Querystring: { bucket: string; key: string } }>("/api/lab/read", async (req) => {
  const { obj, chunks } = await findObject(req.query.bucket, req.query.key);
  const report: ReadReport = { tried: [], failed: [], rebuilt: false };
  const h = createHash("sha256");
  const t0 = performance.now();
  for await (const part of readRange(chunks, obj.durability, 0, Number(obj.size) - 1, report)) h.update(part);
  return { size: Number(obj.size), etag_ok: obj.etag.includes("-") ? null : h.digest("hex") === obj.etag,
    ms: Math.round(performance.now() - t0), ...report };
});

app.post<{ Body: { deep?: boolean } }>("/api/lab/scrub", async (req) => scrub(!!req.body?.deep));
app.post("/api/lab/gc", async () => runGc(10000));
app.post("/api/lab/orphans", async () => sweepOrphans());
app.post("/api/lab/compact", async () =>
  Promise.all(nodes.filter((n) => n.healthy).map(async (n) => ({ node: n.id, ...(await admin(n.id, "/admin/compact")).body as object }))));

// What each durability scheme really costs on disk.
app.get("/api/lab/overhead", async () => {
  const r = await pool.query(
    `SELECT o.durability, c.size, cardinality(array_remove(c.placement, '')) AS copies
     FROM chunks c JOIN objects o ON o.id = c.object_id`);
  const out: Record<string, { logical: number; stored: number; chunks: number; ratio?: number }> = {};
  for (const d of Object.keys(SCHEMES)) out[d] = { logical: 0, stored: 0, chunks: 0 };
  for (const row of r.rows) {
    const s = SCHEMES[row.durability as Durability];
    const per = s.m === 0 ? Number(row.size) : shardSize(Number(row.size), s.k);
    out[row.durability].logical += Number(row.size);
    out[row.durability].stored += per * row.copies;
    out[row.durability].chunks++;
  }
  for (const v of Object.values(out)) v.ratio = v.logical ? +(v.stored / v.logical).toFixed(3) : undefined;
  return out;
});

// Many small objects: shows that per-object cost is metadata and round trips, not bytes.
app.post<{ Body: { bucket: string; count?: number; size?: number } }>("/api/lab/bench", async (req) => {
  const count = Math.min(req.body?.count ?? 200, 5000), size = Math.min(req.body?.size ?? 1024, 1024 * 1024);
  const body = Buffer.alloc(size, 7);
  const lat: number[] = [];
  const t0 = performance.now();
  let next = 0;
  await Promise.all(Array.from({ length: 16 }, async () => {
    while (next < count) {
      const i = next++;
      const t = performance.now();
      await putObject(req.body.bucket, `bench/${Date.now().toString(36)}-${i}`, Readable.from([body]), "application/octet-stream");
      lat.push(performance.now() - t);
    }
  }));
  const secs = (performance.now() - t0) / 1000;
  lat.sort((a, b) => a - b);
  const p = (q: number) => +lat[Math.min(lat.length - 1, Math.floor(q * lat.length))].toFixed(1);
  return { count, size, seconds: +secs.toFixed(2), per_second: Math.round(count / secs), p50_ms: p(0.5), p99_ms: p(0.99) };
});

await init();
await pollHealth();
setInterval(() => pollHealth().catch(() => {}), config.healthEveryMs);
if (process.env.BACKGROUND !== "0") startLoops();
await app.listen({ port: config.port, host: "0.0.0.0" });
console.log(`hầm chứa api :${config.port}, nodes ${nodes.map((n) => n.id).join(",")}`);
