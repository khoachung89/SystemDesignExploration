// Background care: delete unreferenced chunks, re-create missing copies,
// and sweep chunks that a node holds but no object points to.
import { config, type Durability } from "./config.js";
import { idTime, repairChunk, shardName, suspects, type ChunkRef } from "./chunks.js";
import { pool } from "./db.js";
import { deleteChunk, hasChunk, listChunks, nodeById, nodes } from "./nodes.js";

export const lastRun: Record<string, unknown> = {};

export async function runGc(batch = 200) {
  const r = await pool.query("SELECT id, chunk_id, durability, placement FROM gc_queue ORDER BY id LIMIT $1", [batch]);
  let done = 0, waiting = 0;
  for (const row of r.rows) {
    const left: string[] = [];
    for (let i = 0; i < row.placement.length; i++) {
      const node = row.placement[i];
      if (!node) continue;
      try {
        if (!nodeById(node)?.healthy) throw new Error("down");
        await deleteChunk(node, shardName(row.chunk_id, row.durability, i));
      } catch { left.push(node); }
    }
    if (left.length === 0) {
      await pool.query("DELETE FROM gc_queue WHERE id = $1", [row.id]);
      done++;
    } else {
      // Keep only the copies still to delete; try again when the node is back.
      await pool.query("UPDATE gc_queue SET placement = $2 WHERE id = $1",
        [row.id, row.placement.map((p: string) => (left.includes(p) ? p : ""))]);
      waiting++;
    }
  }
  lastRun.gc = { at: new Date().toISOString(), deleted: done, waiting };
  return lastRun.gc;
}

type Row = ChunkRef & { object_id: number; seq: number; durability: Durability };

// Check every chunk (or only the ones reads complained about). "Deep" reads
// each copy in full so the node verifies its checksum; otherwise a cheap
// existence check is enough.
export async function scrub(deep = false, onlySuspects = false) {
  const t0 = performance.now();
  const ids = onlySuspects ? [...suspects] : null;
  if (onlySuspects && ids!.length === 0) return { checked: 0, repaired: 0, failed: 0, ms: 0 };
  const r = await pool.query(
    `SELECT c.object_id, c.seq, c.chunk_id, c.size, c.placement, o.durability
     FROM chunks c JOIN objects o ON o.id = c.object_id
     ${ids ? "WHERE c.chunk_id = ANY($1)" : ""}`, ids ? [ids] : []);
  // Parts of uploads not yet completed also need protecting.
  const parts = await pool.query(
    `SELECT p.upload_id, p.part_no, x.ord, x.val AS ref, u.durability FROM upload_parts p JOIN uploads u USING (upload_id),
       jsonb_array_elements(p.chunks) WITH ORDINALITY AS x(val, ord)`);
  let repaired = 0, failed = 0;
  const check = (node: string, shard: string) => hasChunk(node, shard);
  for (const row of r.rows as Row[]) {
    try {
      const fixed = await repairChunk(row, row.durability, deep, check);
      if (fixed) {
        await pool.query("UPDATE chunks SET placement = $3 WHERE object_id = $1 AND seq = $2", [row.object_id, row.seq, fixed]);
        repaired++;
      }
      if (!fixed || fixed.every(Boolean)) suspects.delete(row.chunk_id);
    } catch { failed++; }
  }
  if (!onlySuspects) {
    for (const p of parts.rows) {
      const ref = p.ref as ChunkRef;
      try {
        const fixed = await repairChunk(ref, p.durability, deep, check);
        if (fixed) {
          await pool.query(
            `UPDATE upload_parts SET chunks = jsonb_set(chunks, ARRAY[($3::int - 1)::text, 'placement'], to_jsonb($4::text[]))
             WHERE upload_id = $1 AND part_no = $2`, [p.upload_id, p.part_no, p.ord, fixed]);
          repaired++;
        }
      } catch { failed++; }
    }
  }
  const res = { checked: r.rowCount, repaired, failed, deep, ms: Math.round(performance.now() - t0) };
  lastRun[onlySuspects ? "repair" : deep ? "deep_scrub" : "scrub"] = { at: new Date().toISOString(), ...res };
  return res;
}

// A node can hold chunks nobody points to: a write that lost its quorum, or
// a node that was down while repair placed a new copy elsewhere. Remove them
// once they are old enough not to belong to an upload still in progress.
export async function sweepOrphans() {
  const known = new Map<string, Set<string>>();
  const add = (chunk: string, d: Durability, placement: string[]) =>
    placement.forEach((node, i) => {
      if (!node) return;
      if (!known.has(node)) known.set(node, new Set());
      known.get(node)!.add(shardName(chunk, d, i));
    });
  const r = await pool.query("SELECT c.chunk_id, c.placement, o.durability FROM chunks c JOIN objects o ON o.id = c.object_id");
  r.rows.forEach((x) => add(x.chunk_id, x.durability, x.placement));
  const p = await pool.query(
    "SELECT x->>'chunk_id' AS chunk_id, ARRAY(SELECT jsonb_array_elements_text(x->'placement')) AS placement, u.durability FROM upload_parts JOIN uploads u USING (upload_id), jsonb_array_elements(chunks) AS x");
  p.rows.forEach((x) => add(x.chunk_id, x.durability, x.placement));
  const g = await pool.query("SELECT chunk_id, durability, placement FROM gc_queue");
  g.rows.forEach((x) => add(x.chunk_id, x.durability, x.placement));
  let removed = 0;
  const now = Date.now();
  for (const n of nodes.filter((n) => n.healthy)) {
    const held = await listChunks(n.id).catch(() => ({}));
    for (const id of Object.keys(held)) {
      if (known.get(n.id)?.has(id)) continue;
      if (now - idTime(id) < config.orphanMinAgeMs) continue;
      await deleteChunk(n.id, id).catch(() => {});
      removed++;
    }
  }
  lastRun.orphans = { at: new Date().toISOString(), removed };
  return lastRun.orphans;
}

export function startLoops() {
  setInterval(() => runGc().catch(() => {}), config.gcEveryMs);
  // Chunks a read had trouble with are repaired soon; a full check runs less often.
  // Suspects are few, so read them in full: a corrupt copy still "exists".
  setInterval(() => scrub(true, true).catch(() => {}), 3000);
  setInterval(() => scrub(false).catch(() => {}), config.scrubEveryMs);
}
