import Fastify, { FastifyReply, FastifyRequest } from "fastify";
import type { PoolClient } from "pg";
import { Readable } from "node:stream";
import { config } from "./config.js";
import { pool } from "./db.js";
import * as store from "./blockstore.js";
import { announce, waitFor, waiting } from "./changes.js";
import { makeToken, readToken } from "./sign.js";
import { cleanPath, conflictName } from "./paths.js";
import { collect } from "./gc.js";

type Req = FastifyRequest & { owner: string };

const MAX_BLOCK = 256 * 1024;
const MAX_BLOCKS = 100_000; // ~25 GB per file at the largest chunk size

function owner(req: FastifyRequest): string {
  return (req as Req).owner;
}

export function buildApi() {
  const app = Fastify({ logger: { level: process.env.LOG_LEVEL ?? "info" }, bodyLimit: 16 * 1024 * 1024 });

  // Allow an empty body with content-type JSON (DELETE and bodiless POSTs).
  app.removeContentTypeParser("application/json");
  app.addContentTypeParser("application/json", { parseAs: "string" }, (_req, body, done) => {
    if (body === "" || body === undefined) return done(null, {});
    try {
      done(null, JSON.parse(body as string));
    } catch {
      done(Object.assign(new Error("JSON không hợp lệ"), { statusCode: 400 }), undefined);
    }
  });

  app.get("/healthz", async () => ({ ok: true }));

  // Demo sign-in by name only; enough to keep each person's files apart.
  app.post("/api/login", async (req, reply) => {
    const name = String((req.body as { name?: unknown } | null)?.name ?? "").trim().toLowerCase();
    if (!/^[a-z0-9_-]{2,32}$/.test(name)) return reply.code(400).send({ error: "tên 2–32 ký tự: a-z, 0-9, _ hoặc -" });
    return { token: makeToken(config.tokenSecret, name), user: name };
  });

  app.addHook("onRequest", async (req, reply) => {
    if (!req.url.startsWith("/api/") || req.url.startsWith("/api/login")) return;
    const h = req.headers.authorization ?? "";
    const q = (req.query as { token?: string } | undefined)?.token;
    const user = readToken(config.tokenSecret, h.startsWith("Bearer ") ? h.slice(7) : q ?? "");
    if (!user) return reply.code(401).send({ error: "cần đăng nhập" });
    (req as Req).owner = user;
  });

  // Step 1 of an upload: which of these blocks does the server not have yet?
  // Only those get upload links; the rest are already stored (by anyone).
  app.post("/api/blocks/check", async (req, reply) => {
    const hashes = (req.body as { hashes?: unknown })?.hashes;
    if (!Array.isArray(hashes) || hashes.length > MAX_BLOCKS || !hashes.every((h) => typeof h === "string" && store.HASH_RE.test(h)))
      return reply.code(400).send({ error: "hashes phải là mảng sha256" });
    const unique = [...new Set(hashes as string[])];
    const miss = await store.missing(unique);
    return {
      asked: hashes.length,
      unique: unique.length,
      missing: miss.map((hash) => ({ hash, upload_url: store.link("PUT", hash) })),
    };
  });

  // Step 2: commit a file version as an ordered list of blocks. base_version
  // is the version the client started from (0 for a new file). If someone
  // else saved in between, nothing is overwritten: this save becomes a
  // separate "conflict copy" next to the original.
  app.post("/api/files/commit", async (req, reply) => {
    const b = req.body as { path?: unknown; base_version?: unknown; blocks?: unknown; device?: unknown };
    const path = cleanPath(b?.path);
    const base = Number(b?.base_version ?? 0);
    const device = typeof b?.device === "string" ? b.device.slice(0, 60) : "";
    if (!path || !Number.isInteger(base) || base < 0) return reply.code(400).send({ error: "path hoặc base_version không hợp lệ" });
    if (!Array.isArray(b.blocks) || b.blocks.length > MAX_BLOCKS) return reply.code(400).send({ error: "blocks không hợp lệ" });
    const blocks: string[] = [];
    const sizes: number[] = [];
    for (const x of b.blocks as Array<{ hash?: unknown; size?: unknown }>) {
      if (typeof x?.hash !== "string" || !store.HASH_RE.test(x.hash) || !Number.isInteger(x.size) || (x.size as number) < 1 || (x.size as number) > MAX_BLOCK)
        return reply.code(400).send({ error: "mỗi block cần hash sha256 và size 1–262144" });
      blocks.push(x.hash);
      sizes.push(x.size as number);
    }
    // Never point a file at a block that is not stored.
    const miss = await store.missing([...new Set(blocks)]);
    if (miss.length) return reply.code(409).send({ error: "còn block chưa tải lên", missing: miss });
    const size = sizes.reduce((s, n) => s + n, 0);
    const me = owner(req);

    const result = await tx(async (c) => {
      const cur = await c.query("SELECT id, version FROM files WHERE owner=$1 AND path=$2 AND deleted_at IS NULL FOR UPDATE", [me, path]);
      const row = cur.rows[0] as { id: string; version: number } | undefined;
      if (row && row.version === base) return saveVersion(c, me, Number(row.id), path, row.version + 1, size, blocks, sizes, device, "put");
      if (!row && base === 0) return createFile(c, me, path, size, blocks, sizes, device, "put");
      // Conflict: the file moved on (or was deleted) since the client read it.
      const copy = conflictName(path, device || "thiết bị khác");
      const saved = await createFile(c, me, copy, size, blocks, sizes, device, "conflict");
      return { ...saved, status: "conflict", original_path: path, server_version: row?.version ?? null };
    });
    await announce(me);
    return result;
  });

  app.get("/api/files", async (req) => {
    const q = req.query as { trash?: string };
    const r = await pool.query(
      `SELECT id, path, version, size, updated_at, updated_by, deleted_at,
              (SELECT count(*) FROM versions v WHERE v.file_id = f.id)::int AS versions
         FROM files f WHERE owner=$1 AND (deleted_at IS ${q.trash ? "NOT" : ""} NULL) ORDER BY path`,
      [owner(req)],
    );
    const cur = await pool.query("SELECT coalesce(max(seq),0)::text AS seq FROM changes WHERE owner=$1", [owner(req)]);
    return { files: r.rows.map(fileOut), cursor: Number(cur.rows[0].seq) };
  });

  app.get("/api/files/:id", async (req, reply) => {
    const f = await findFile(req);
    if (!f) return reply.code(404).send({ error: "không có file" });
    const v = await pool.query(
      "SELECT version, size, array_length(blocks,1) AS blocks, device, created_at FROM versions WHERE file_id=$1 ORDER BY version DESC",
      [f.id],
    );
    return { ...fileOut(f), history: v.rows };
  });

  // Manifest: the block list for a version, with signed read links. The
  // client fetches blocks straight from the block store and joins them.
  app.get("/api/files/:id/manifest", async (req, reply) => {
    const v = await findVersion(req);
    if (!v) return reply.code(404).send({ error: "không có phiên bản này" });
    return {
      path: v.path,
      version: v.version,
      size: Number(v.size),
      blocks: v.blocks.map((hash: string, i: number) => ({ hash, size: v.block_sizes[i], url: store.link("GET", hash) })),
    };
  });

  // Convenience download through the API (the sync client and curl use it).
  app.get("/api/files/:id/download", async (req, reply) => {
    const v = await findVersion(req);
    if (!v) return reply.code(404).send({ error: "không có phiên bản này" });
    const blocks: string[] = v.blocks;
    async function* body() {
      for (const h of blocks) {
        const r = await store.read(h);
        yield Buffer.from(await r.arrayBuffer());
      }
    }
    const name = v.path.split("/").pop() ?? "file";
    reply
      .header("content-type", "application/octet-stream")
      .header("content-length", String(v.size))
      .header("content-disposition", `attachment; filename*=UTF-8''${encodeURIComponent(name)}`)
      .header("x-file-version", String(v.version));
    return reply.send(Readable.from(body()));
  });

  // Restore = save an old block list as a new version. Nothing is uploaded.
  app.post("/api/files/:id/restore", async (req, reply) => {
    const want = Number((req.body as { version?: unknown })?.version);
    const me = owner(req);
    const res = await tx(async (c) => {
      const f = (await c.query("SELECT * FROM files WHERE id=$1 AND owner=$2 AND deleted_at IS NULL FOR UPDATE", [paramId(req), me])).rows[0];
      if (!f) return null;
      const v = (await c.query("SELECT * FROM versions WHERE file_id=$1 AND version=$2", [f.id, want])).rows[0];
      if (!v) return null;
      return saveVersion(c, me, Number(f.id), f.path, f.version + 1, Number(v.size), v.blocks, v.block_sizes, "khôi phục v" + want, "put");
    });
    if (!res) return reply.code(404).send({ error: "không có file hoặc phiên bản" });
    await announce(me);
    return res;
  });

  app.delete("/api/files/:id", async (req, reply) => {
    const me = owner(req);
    const ok = await tx(async (c) => {
      const f = (await c.query("UPDATE files SET deleted_at=now(), updated_at=now() WHERE id=$1 AND owner=$2 AND deleted_at IS NULL RETURNING *", [paramId(req), me])).rows[0];
      if (f) await change(c, me, f.id, f.path, "delete", f.version, "");
      return !!f;
    });
    if (!ok) return reply.code(404).send({ error: "không có file" });
    await announce(me);
    return reply.code(204).send();
  });

  app.post("/api/files/:id/undelete", async (req, reply) => {
    const me = owner(req);
    const res = await tx(async (c) => {
      const f = (await c.query("SELECT * FROM files WHERE id=$1 AND owner=$2 AND deleted_at IS NOT NULL FOR UPDATE", [paramId(req), me])).rows[0];
      if (!f) return { code: 404 };
      const taken = await c.query("SELECT 1 FROM files WHERE owner=$1 AND path=$2 AND deleted_at IS NULL", [me, f.path]);
      if (taken.rowCount) return { code: 409 };
      await c.query("UPDATE files SET deleted_at=NULL, updated_at=now() WHERE id=$1", [f.id]);
      await change(c, me, f.id, f.path, "undelete", f.version, "");
      return { code: 200 };
    });
    if (res.code !== 200) return reply.code(res.code).send({ error: res.code === 409 ? "đã có file khác cùng đường dẫn" : "không có file trong thùng rác" });
    await announce(me);
    return { ok: true };
  });

  app.post("/api/files/:id/move", async (req, reply) => {
    const to = cleanPath((req.body as { path?: unknown })?.path);
    if (!to) return reply.code(400).send({ error: "đường dẫn mới không hợp lệ" });
    const me = owner(req);
    try {
      const f = await tx(async (c) => {
        const row = (await c.query("UPDATE files SET path=$3, updated_at=now() WHERE id=$1 AND owner=$2 AND deleted_at IS NULL RETURNING *", [paramId(req), me, to])).rows[0];
        if (row) await change(c, me, row.id, to, "move", row.version, "");
        return row;
      });
      if (!f) return reply.code(404).send({ error: "không có file" });
    } catch (e) {
      if ((e as { code?: string }).code === "23505") return reply.code(409).send({ error: "đã có file ở đường dẫn đó" });
      throw e;
    }
    await announce(me);
    return { ok: true, path: to };
  });

  // Sync feed. A client remembers the last seq it applied and asks for what
  // came after. With nothing new, the request is held open (long poll) until
  // a change is announced or LONG_POLL_S passes.
  app.get("/api/changes", async (req) => {
    const q = req.query as { cursor?: string; wait?: string };
    const cursor = Math.max(0, Number(q.cursor ?? 0) || 0);
    const wait = Math.min(Math.max(Number(q.wait ?? config.longPollS) || 0, 0), 55);
    const me = owner(req);
    const read = () =>
      pool.query(
        "SELECT seq::int, file_id::int, path, kind, version, device, at FROM changes WHERE owner=$1 AND seq>$2 ORDER BY seq LIMIT 500",
        [me, cursor],
      );
    let r = await read();
    if (r.rowCount === 0 && wait > 0) {
      const ac = new AbortController();
      req.raw.once("close", () => ac.abort());
      await waitFor(me, wait * 1000, ac.signal);
      r = await read();
    }
    const changes = r.rows;
    return { changes, cursor: changes.length ? changes[changes.length - 1].seq : cursor, more: changes.length === 500 };
  });

  // How much space deduplication and compression save, across all users.
  app.get("/api/stats", async (req) => {
    const s = await pool.query(`
      SELECT
        (SELECT coalesce(sum(size),0) FROM files WHERE deleted_at IS NULL)::bigint AS live_bytes,
        (SELECT count(*) FROM files WHERE deleted_at IS NULL)::int AS live_files,
        (SELECT coalesce(sum(size),0) FROM versions)::bigint AS all_version_bytes,
        (SELECT count(*) FROM versions)::int AS versions,
        (SELECT count(*) FROM (SELECT DISTINCT unnest(blocks) FROM versions) u)::int AS referenced_blocks,
        (SELECT coalesce(sum(sz),0) FROM (SELECT DISTINCT b, sz FROM versions, unnest(blocks, block_sizes) AS t(b, sz)) u)::bigint AS unique_bytes`);
    const mine = await pool.query("SELECT count(*)::int AS files, coalesce(sum(size),0)::bigint AS bytes FROM files WHERE owner=$1 AND deleted_at IS NULL", [owner(req)]);
    const bs = await store.stats();
    const row = s.rows[0];
    const all = Number(row.all_version_bytes);
    return {
      you: { files: mine.rows[0].files, bytes: Number(mine.rows[0].bytes) },
      live_files: row.live_files,
      live_bytes: Number(row.live_bytes),
      versions: row.versions,
      all_version_bytes: all,
      referenced_blocks: row.referenced_blocks,
      unique_bytes: Number(row.unique_bytes),
      stored_blocks: bs.blocks,
      stored_bytes: bs.stored_bytes,
      upload_puts: bs.puts,
      upload_dedup_puts: bs.dedup_puts,
      dedup_ratio: Number(row.unique_bytes) ? all / Number(row.unique_bytes) : 1,
      compression_ratio: bs.stored_bytes ? Number(row.unique_bytes) / bs.stored_bytes : 1,
      long_polls_waiting_here: waiting(),
    };
  });

  app.post("/api/admin/gc", async () => collect());

  return app;
}

// ---- helpers ----

async function tx<T>(fn: (c: PoolClient) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    const out = await fn(c);
    await c.query("COMMIT");
    return out;
  } catch (e) {
    await c.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}

async function change(c: PoolClient, me: string, fileId: number, path: string, kind: string, version: number, device: string) {
  await c.query("INSERT INTO changes (owner, file_id, path, kind, version, device) VALUES ($1,$2,$3,$4,$5,$6)", [me, fileId, path, kind, version, device]);
}

async function createFile(c: PoolClient, me: string, path: string, size: number, blocks: string[], sizes: number[], device: string, kind: string) {
  const f = await c.query("INSERT INTO files (owner, path, version, size, updated_by) VALUES ($1,$2,0,0,$3) RETURNING id", [me, path, device]);
  return saveVersion(c, me, Number(f.rows[0].id), path, 1, size, blocks, sizes, device, kind);
}

async function saveVersion(c: PoolClient, me: string, fileId: number, path: string, version: number, size: number, blocks: string[], sizes: number[], device: string, kind: string) {
  await c.query("INSERT INTO versions (file_id, version, size, blocks, block_sizes, device) VALUES ($1,$2,$3,$4,$5,$6)", [fileId, version, size, blocks, sizes, device]);
  await c.query("UPDATE files SET version=$2, size=$3, updated_at=now(), updated_by=$4 WHERE id=$1", [fileId, version, size, device]);
  // Keep the newest N versions; older block lists go, and the garbage
  // collector later frees blocks no version points to any more.
  await c.query("DELETE FROM versions WHERE file_id=$1 AND version <= $2", [fileId, version - config.keepVersions]);
  await change(c, me, fileId, path, kind, version, device);
  return { status: "saved", id: fileId, path, version, size, blocks: blocks.length };
}

function paramId(req: FastifyRequest): number {
  return Number((req.params as { id: string }).id) || 0;
}

async function findFile(req: FastifyRequest) {
  return (await pool.query("SELECT * FROM files WHERE id=$1 AND owner=$2", [paramId(req), owner(req)])).rows[0];
}

async function findVersion(req: FastifyRequest) {
  const want = (req.query as { version?: string }).version;
  const r = await pool.query(
    `SELECT f.path, v.* FROM files f JOIN versions v ON v.file_id=f.id
      WHERE f.id=$1 AND f.owner=$2 AND v.version = coalesce($3::int, f.version)`,
    [paramId(req), owner(req), want ? Number(want) : null],
  );
  return r.rows[0];
}

function fileOut(f: Record<string, unknown>) {
  return {
    id: Number(f.id),
    path: f.path,
    version: f.version,
    size: Number(f.size),
    updated_at: f.updated_at,
    updated_by: f.updated_by,
    deleted_at: f.deleted_at ?? null,
    versions: f.versions ?? undefined,
  };
}

export type { FastifyReply };
