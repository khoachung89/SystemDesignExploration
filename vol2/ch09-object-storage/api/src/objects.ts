// Buckets, objects, versions and multipart uploads: the metadata side.
import { createHash, randomBytes } from "node:crypto";
import type { Readable } from "node:stream";
import type pg from "pg";
import { config, type Durability } from "./config.js";
import { readChunk, writeChunk, type ChunkRef, type ReadReport } from "./chunks.js";
import { pool, tx } from "./db.js";

export class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export type Bucket = { id: number; name: string; versioning: boolean; durability: Durability };

const BUCKET_RE = /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/;

export async function getBucket(name: string): Promise<Bucket> {
  const r = await pool.query("SELECT id, name, versioning, durability FROM buckets WHERE name = $1", [name]);
  if (!r.rowCount) throw new HttpError(404, `không có bucket ${name}`);
  return r.rows[0];
}

export async function createBucket(name: string, versioning: boolean, durability: Durability) {
  if (!BUCKET_RE.test(name)) throw new HttpError(400, "tên bucket: 3–63 ký tự a-z, 0-9, dấu gạch ngang");
  if (durability !== "replica3" && durability !== "ec4+2") throw new HttpError(400, "durability phải là replica3 hoặc ec4+2");
  const r = await pool.query(
    "INSERT INTO buckets (name, versioning, durability) VALUES ($1, $2, $3) ON CONFLICT (name) DO NOTHING RETURNING id",
    [name, versioning, durability]);
  if (!r.rowCount) throw new HttpError(409, `bucket ${name} đã có`);
  return getBucket(name);
}

export function validKey(key: string) {
  if (!key || key.length > 1024 || key.startsWith("/") || key.includes("\0")) {
    throw new HttpError(400, "tên object không hợp lệ");
  }
}

// Move an object row's chunks to the delete queue, then drop the row.
async function retire(c: pg.PoolClient, objectId: number, durability: string) {
  await c.query(
    `INSERT INTO gc_queue (chunk_id, durability, placement)
     SELECT chunk_id, $2, placement FROM chunks WHERE object_id = $1`, [objectId, durability]);
  await c.query("DELETE FROM objects WHERE id = $1", [objectId]);
}

const newVersion = () => `${Date.now().toString(36)}${randomBytes(5).toString("hex")}`;

// Insert a finished object. The bytes are already on the nodes; this one
// transaction is the moment the object becomes visible, all or nothing.
async function commitObject(b: Bucket, key: string, size: number, etag: string, contentType: string, chunks: ChunkRef[]) {
  return tx(async (c) => {
    const prev = await c.query(
      "SELECT id FROM objects WHERE bucket_id = $1 AND key = $2 AND is_latest FOR UPDATE", [b.id, key]);
    if (prev.rowCount) {
      if (b.versioning) await c.query("UPDATE objects SET is_latest = false WHERE id = $1", [prev.rows[0].id]);
      else await retire(c, prev.rows[0].id, b.durability);
    }
    const versionId = b.versioning ? newVersion() : "null";
    const o = await c.query(
      `INSERT INTO objects (bucket_id, key, version_id, is_latest, size, etag, content_type, durability)
       VALUES ($1, $2, $3, true, $4, $5, $6, $7) RETURNING id, created_at`,
      [b.id, key, versionId, size, etag, contentType, b.durability]);
    const oid = o.rows[0].id;
    for (let i = 0; i < chunks.length; i++) {
      await c.query("INSERT INTO chunks (object_id, seq, chunk_id, size, placement) VALUES ($1, $2, $3, $4, $5)",
        [oid, i, chunks[i].chunk_id, chunks[i].size, chunks[i].placement]);
    }
    return { key, version_id: versionId, size, etag, chunks: chunks.length };
  });
}

// Cut a stream into fixed-size chunks and write each as soon as it is full,
// so memory use stays at about one chunk whatever the object size.
async function writeStream(body: Readable, d: Durability, limit: number) {
  const hash = createHash("sha256");
  const refs: ChunkRef[] = [];
  let buf: Buffer = Buffer.alloc(0);
  let size = 0;
  const flush = async (final: boolean) => {
    while (buf.length >= config.chunkSize || (final && buf.length > 0)) {
      const piece = buf.subarray(0, config.chunkSize);
      buf = buf.subarray(piece.length);
      refs.push(await writeChunk(piece, d));
    }
  };
  for await (const part of body) {
    const b = part as Buffer;
    size += b.length;
    if (size > limit) throw new HttpError(413, "object quá lớn, hãy dùng tải lên nhiều phần");
    hash.update(b);
    buf = buf.length ? Buffer.concat([buf, b]) : b;
    if (buf.length >= config.chunkSize) await flush(false);
  }
  await flush(true);
  return { refs, size, etag: hash.digest("hex") };
}

export async function putObject(bucket: string, key: string, body: Readable, contentType: string) {
  validKey(key);
  const b = await getBucket(bucket);
  const t0 = performance.now();
  const { refs, size, etag } = await writeStream(body, b.durability, 512 * 1024 * 1024);
  const res = await commitObject(b, key, size, etag, contentType, refs);
  return { ...res, ms: Math.round(performance.now() - t0) };
}

type ObjRow = { id: number; key: string; version_id: string; size: string; etag: string; content_type: string;
  durability: Durability; delete_marker: boolean; created_at: Date };

export async function findObject(bucket: string, key: string, versionId?: string) {
  const b = await getBucket(bucket);
  const r = versionId
    ? await pool.query("SELECT * FROM objects WHERE bucket_id = $1 AND key = $2 AND version_id = $3", [b.id, key, versionId])
    : await pool.query("SELECT * FROM objects WHERE bucket_id = $1 AND key = $2 AND is_latest", [b.id, key]);
  const o = r.rows[0] as ObjRow | undefined;
  if (!o || (o.delete_marker && !versionId)) throw new HttpError(404, `không có ${key}`);
  if (o.delete_marker) throw new HttpError(405, "phiên bản này là dấu xóa");
  const ch = await pool.query("SELECT chunk_id, size, placement FROM chunks WHERE object_id = $1 ORDER BY seq", [o.id]);
  return { obj: o, chunks: ch.rows as ChunkRef[] };
}

// Stream the bytes in [start, end] by reading only the chunks that overlap.
export async function* readRange(chunks: ChunkRef[], d: Durability, start: number, end: number, report?: ReadReport) {
  let pos = 0;
  for (const ch of chunks) {
    const cStart = pos, cEnd = pos + ch.size - 1;
    pos += ch.size;
    if (cEnd < start) continue;
    if (cStart > end) break;
    const data = await readChunk(ch, d, report);
    yield data.subarray(Math.max(0, start - cStart), Math.min(ch.size, end - cStart + 1));
  }
}

export async function deleteObject(bucket: string, key: string, versionId?: string) {
  const b = await getBucket(bucket);
  return tx(async (c) => {
    if (versionId) {
      // Removing one version for good; if it was the latest, the one before takes its place.
      const r = await c.query(
        "SELECT id, is_latest FROM objects WHERE bucket_id = $1 AND key = $2 AND version_id = $3 FOR UPDATE",
        [b.id, key, versionId]);
      if (!r.rowCount) throw new HttpError(404, "không có phiên bản này");
      await retire(c, r.rows[0].id, b.durability);
      if (r.rows[0].is_latest) {
        await c.query(
          `UPDATE objects SET is_latest = true WHERE id = (
             SELECT id FROM objects WHERE bucket_id = $1 AND key = $2 ORDER BY id DESC LIMIT 1)`, [b.id, key]);
      }
      return { deleted: versionId };
    }
    const cur = await c.query("SELECT id FROM objects WHERE bucket_id = $1 AND key = $2 AND is_latest FOR UPDATE", [b.id, key]);
    if (b.versioning) {
      // Nothing is erased: a delete marker becomes the latest version and
      // older versions stay readable by id.
      if (cur.rowCount) await c.query("UPDATE objects SET is_latest = false WHERE id = $1", [cur.rows[0].id]);
      const v = newVersion();
      await c.query(
        `INSERT INTO objects (bucket_id, key, version_id, is_latest, delete_marker, durability)
         VALUES ($1, $2, $3, true, true, $4)`, [b.id, key, v, b.durability]);
      return { delete_marker: v };
    }
    if (!cur.rowCount) throw new HttpError(404, `không có ${key}`);
    await retire(c, cur.rows[0].id, b.durability);
    return { deleted: key };
  });
}

// List like folders: keys sharing a prefix up to the delimiter fold into one
// "common prefix". Paging is by the last key seen, never by offset, so page
// 1000 costs the same as page 1.
export async function listObjects(bucket: string, prefix = "", delimiter = "", after = "", limit = 100) {
  const b = await getBucket(bucket);
  limit = Math.min(Math.max(limit, 1), 1000);
  const items: { key: string; size: number; etag: string; content_type: string; created_at: Date; version_id: string }[] = [];
  const prefixes: string[] = [];
  let cursor = after;
  let more = false;
  // Pull rows in batches; each folder seen jumps the cursor past the folder.
  while (items.length + prefixes.length < limit) {
    const r = await pool.query(
      `SELECT key, size, etag, content_type, created_at, version_id FROM objects
       WHERE bucket_id = $1 AND is_latest AND NOT delete_marker AND key > $2
         AND key >= $3 AND key < $3 || chr(1114111)
       ORDER BY key COLLATE "C" LIMIT $4`, [b.id, cursor, prefix, limit + 1]);
    if (!r.rowCount) break;
    for (const row of r.rows) {
      if (items.length + prefixes.length >= limit) { more = true; break; }
      const rest = row.key.slice(prefix.length);
      const cut = delimiter ? rest.indexOf(delimiter) : -1;
      if (cut >= 0) {
        const p = prefix + rest.slice(0, cut + delimiter.length);
        prefixes.push(p);
        cursor = p + "\u{10FFFF}";
        break; // re-query from after this folder
      }
      items.push({ ...row, size: Number(row.size) });
      cursor = row.key;
    }
    if (more) break;
    if (r.rowCount <= limit && cursor === r.rows[r.rows.length - 1].key) break;
  }
  // The page filled up exactly on a folder: look once for anything after it.
  if (!more && items.length + prefixes.length >= limit) {
    const r = await pool.query(
      `SELECT 1 FROM objects WHERE bucket_id = $1 AND is_latest AND NOT delete_marker AND key > $2
         AND key >= $3 AND key < $3 || chr(1114111) LIMIT 1`, [b.id, cursor, prefix]);
    more = !!r.rowCount;
  }
  return { bucket, prefix, delimiter, objects: items, common_prefixes: prefixes,
    next_after: more ? cursor : null };
}

export async function listVersions(bucket: string, key: string) {
  const b = await getBucket(bucket);
  const r = await pool.query(
    `SELECT version_id, is_latest, delete_marker, size, etag, created_at FROM objects
     WHERE bucket_id = $1 AND key = $2 ORDER BY id DESC`, [b.id, key]);
  return r.rows.map((x) => ({ ...x, size: Number(x.size) }));
}

// --- multipart upload: big files go up in parts, in parallel, and a failed
// part is retried alone. Completing only stitches metadata together.
export async function startUpload(bucket: string, key: string, contentType: string) {
  validKey(key);
  const b = await getBucket(bucket);
  const id = randomBytes(12).toString("hex");
  await pool.query("INSERT INTO uploads (upload_id, bucket_id, key, content_type, durability) VALUES ($1, $2, $3, $4, $5)",
    [id, b.id, key, contentType, b.durability]);
  return { upload_id: id, key, chunk_size: config.chunkSize };
}

async function getUpload(id: string) {
  const r = await pool.query("SELECT * FROM uploads WHERE upload_id = $1", [id]);
  if (!r.rowCount) throw new HttpError(404, "không có lượt tải lên này");
  return r.rows[0] as { upload_id: string; bucket_id: number; key: string; content_type: string; durability: Durability };
}

export async function putPart(id: string, partNo: number, body: Readable) {
  if (!Number.isInteger(partNo) || partNo < 1 || partNo > 10000) throw new HttpError(400, "số phần 1–10000");
  const u = await getUpload(id);
  const { refs, size, etag } = await writeStream(body, u.durability, 256 * 1024 * 1024);
  // Uploading the same part number again replaces it; the old chunks are queued for deletion.
  await tx(async (c) => {
    const old = await c.query("SELECT chunks FROM upload_parts WHERE upload_id = $1 AND part_no = $2 FOR UPDATE", [id, partNo]);
    for (const ch of (old.rows[0]?.chunks ?? []) as ChunkRef[]) {
      await c.query("INSERT INTO gc_queue (chunk_id, durability, placement) VALUES ($1, $2, $3)", [ch.chunk_id, u.durability, ch.placement]);
    }
    await c.query(
      `INSERT INTO upload_parts (upload_id, part_no, size, etag, chunks) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (upload_id, part_no) DO UPDATE SET size = EXCLUDED.size, etag = EXCLUDED.etag, chunks = EXCLUDED.chunks`,
      [id, partNo, size, etag, JSON.stringify(refs)]);
  });
  return { part_no: partNo, size, etag };
}

export async function completeUpload(id: string, parts: number[]) {
  const u = await getUpload(id);
  const r = await pool.query("SELECT part_no, size, etag, chunks FROM upload_parts WHERE upload_id = $1 ORDER BY part_no", [id]);
  const byNo = new Map(r.rows.map((p) => [p.part_no as number, p]));
  if (!parts.length || parts.some((n) => !byNo.has(n))) throw new HttpError(400, "thiếu phần hoặc danh sách phần trống");
  if (parts.some((n, i) => i > 0 && n <= parts[i - 1])) throw new HttpError(400, "số phần phải tăng dần");
  const chosen = parts.map((n) => byNo.get(n)!);
  const refs = chosen.flatMap((p) => p.chunks as ChunkRef[]);
  const size = chosen.reduce((s, p) => s + Number(p.size), 0);
  // The whole-object hash would need every byte read again; a hash of the
  // part hashes plus the part count is cheap and still detects a wrong part.
  const etag = `${createHash("sha256").update(chosen.map((p) => p.etag).join("")).digest("hex")}-${chosen.length}`;
  const b = (await pool.query("SELECT id, name, versioning, durability FROM buckets WHERE id = $1", [u.bucket_id])).rows[0] as Bucket;
  const res = await commitObject(b, u.key, size, etag, u.content_type, refs);
  await tx(async (c) => {
    // Parts uploaded but not used in the final list are garbage.
    for (const p of r.rows.filter((p) => !parts.includes(p.part_no))) {
      for (const ch of p.chunks as ChunkRef[]) {
        await c.query("INSERT INTO gc_queue (chunk_id, durability, placement) VALUES ($1, $2, $3)", [ch.chunk_id, u.durability, ch.placement]);
      }
    }
    await c.query("DELETE FROM uploads WHERE upload_id = $1", [id]);
  });
  return res;
}

export async function abortUpload(id: string) {
  const u = await getUpload(id);
  await tx(async (c) => {
    await c.query(
      `INSERT INTO gc_queue (chunk_id, durability, placement)
       SELECT x->>'chunk_id', $2, ARRAY(SELECT jsonb_array_elements_text(x->'placement'))
       FROM upload_parts, jsonb_array_elements(chunks) AS x WHERE upload_id = $1`, [id, u.durability]);
    await c.query("DELETE FROM uploads WHERE upload_id = $1", [id]);
  });
  return { aborted: id };
}
