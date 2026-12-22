// Writing and reading one chunk across nodes, for either durability scheme.
import { randomBytes } from "node:crypto";
import { SCHEMES, type Durability } from "./config.js";
import { decode, encode, rebuildShard } from "./erasure.js";
import { getChunk, NodeError, nodeById, putChunk, rank } from "./nodes.js";

export type ChunkRef = { chunk_id: string; size: number; placement: string[] };

// Chunk ids start with the time so the orphan sweep can leave recent ones
// (an upload still in progress) alone.
export const newChunkId = () => `${Date.now().toString(36)}-${randomBytes(6).toString("hex")}`;
export const idTime = (id: string) => parseInt(id.split("-")[0], 36);
const shardId = (chunk: string, d: Durability, i: number) => (d === "replica3" ? chunk : `${chunk}.s${i}`);

// Problems seen while reading, for the repair loop to fix.
export const suspects = new Set<string>();

// Not enough nodes answered: the caller can try again later, so 503, not 500.
export class Unavailable extends Error { statusCode = 503; }

export async function writeChunk(data: Uint8Array, d: Durability): Promise<ChunkRef> {
  const id = newChunkId();
  const s = SCHEMES[d];
  const targets = rank(id).slice(0, s.copies);
  const pieces = d === "replica3" ? targets.map(() => data) : encode(data, s.k, s.m);
  const placement = Array<string>(s.copies).fill("");
  // Ask more nodes than strictly needed and accept once a quorum succeeds:
  // 2 of 3 copies, or 5 of 6 shards. The missing one is added by repair.
  const need = d === "replica3" ? 2 : s.k + 1;
  await Promise.all(targets.map(async (n, i) => {
    try {
      await putChunk(n.id, shardId(id, d, i), pieces[i]);
      placement[i] = n.id;
    } catch { /* counted below */ }
  }));
  const ok = placement.filter(Boolean).length;
  if (ok < need) throw new Unavailable(`chỉ ghi được ${ok}/${s.copies} bản, cần ít nhất ${need}`);
  if (ok < s.copies) suspects.add(id);
  return { chunk_id: id, size: data.length, placement };
}

export type ReadReport = { tried: string[]; failed: { node: string; status: number; corrupt: boolean }[]; rebuilt: boolean };

export async function readChunk(ref: ChunkRef, d: Durability, report?: ReadReport): Promise<Buffer> {
  const s = SCHEMES[d];
  const fail = (e: unknown, node: string) => {
    const ne = e instanceof NodeError ? e : new NodeError(node, 0);
    report?.failed.push({ node, status: ne.status, corrupt: ne.corrupt });
    suspects.add(ref.chunk_id);
  };
  if (d === "replica3") {
    // Healthy nodes first; a corrupt or missing copy just moves on to the next.
    const order = ref.placement.filter(Boolean)
      .sort((a, b) => Number(nodeById(b)?.healthy ?? false) - Number(nodeById(a)?.healthy ?? false));
    for (const node of order) {
      report?.tried.push(node);
      try {
        return await getChunk(node, ref.chunk_id);
      } catch (e) { fail(e, node); }
    }
    throw new Unavailable(`không còn bản nào đọc được của chunk ${ref.chunk_id}`);
  }
  // Erasure coded: fetch the k data shards; only if one fails, fetch parity.
  const shards: (Buffer | null)[] = Array(s.copies).fill(null);
  const fetchShard = async (i: number) => {
    const node = ref.placement[i];
    if (!node) return;
    report?.tried.push(node);
    try { shards[i] = await getChunk(node, shardId(ref.chunk_id, d, i)); } catch (e) { fail(e, node); }
  };
  await Promise.all([...Array(s.k).keys()].map(fetchShard));
  if (shards.slice(0, s.k).some((x) => !x)) {
    await Promise.all([...Array(s.m).keys()].map((j) => fetchShard(s.k + j)));
    if (report) report.rebuilt = true;
  }
  return decode(shards, s.k, s.m, ref.size);
}

// Bring one chunk back to full strength. Returns the new placement, or null
// if nothing needed doing.
export async function repairChunk(ref: ChunkRef, d: Durability, deep: boolean, check: (node: string, shard: string) => Promise<boolean>): Promise<string[] | null> {
  const s = SCHEMES[d];
  const bad: number[] = [];
  for (let i = 0; i < s.copies; i++) {
    const node = ref.placement[i];
    const n = node ? nodeById(node) : undefined;
    if (!node || !n || !n.healthy) { bad.push(i); continue; }
    try {
      if (deep) await getChunk(node, shardId(ref.chunk_id, d, i)); // reads and checks the CRC
      else if (!(await check(node, shardId(ref.chunk_id, d, i)))) bad.push(i);
    } catch { bad.push(i); }
  }
  if (bad.length === 0) return null;
  const placement = [...ref.placement];
  const holders = new Set(placement.filter((p, i) => p && !bad.includes(i)));
  let data: Buffer | null = null;
  let shards: (Buffer | null)[] = [];
  if (d === "replica3") {
    for (const i of [...Array(s.copies).keys()].filter((i) => !bad.includes(i))) {
      try { data = await getChunk(placement[i], ref.chunk_id); break; } catch { /* try next */ }
    }
    if (!data) throw new Error(`chunk ${ref.chunk_id}: mất hết bản sao`);
  } else {
    shards = await Promise.all([...Array(s.copies).keys()].map(async (i) =>
      bad.includes(i) ? null : getChunk(placement[i], shardId(ref.chunk_id, d, i)).catch(() => null)));
    if (shards.filter(Boolean).length < s.k) throw new Error(`chunk ${ref.chunk_id}: còn dưới ${s.k} mảnh`);
  }
  for (const i of bad) {
    const piece = d === "replica3" ? data! : rebuildShard(shards, s.k, s.m, ref.size, i);
    // A corrupt copy on a healthy node is simply overwritten in place.
    const current = placement[i] && nodeById(placement[i])?.healthy ? placement[i] : "";
    const target = current || rank(ref.chunk_id, holders)[0]?.id;
    if (!target) continue; // not enough healthy nodes; try again next round
    try {
      await putChunk(target, shardId(ref.chunk_id, d, i), piece);
      placement[i] = target;
      holders.add(target);
    } catch { /* next round */ }
  }
  return placement;
}

export const shardName = shardId;
