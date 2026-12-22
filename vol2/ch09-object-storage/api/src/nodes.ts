import { createHash } from "node:crypto";
import { config } from "./config.js";

export type Node = { id: string; url: string; healthy: boolean; lastOk: number; stats?: unknown };

export const nodes: Node[] = config.nodes.map((n) => ({ ...n, healthy: true, lastOk: Date.now() }));
const byId = new Map(nodes.map((n) => [n.id, n]));
export const nodeById = (id: string) => byId.get(id);

export async function pollHealth() {
  await Promise.all(nodes.map(async (n) => {
    try {
      const r = await fetch(`${n.url}/stats`, { signal: AbortSignal.timeout(1500) });
      const s = (await r.json()) as { failed: boolean };
      n.stats = s;
      n.healthy = r.ok && !s.failed;
      if (n.healthy) n.lastOk = Date.now();
    } catch {
      n.healthy = false;
      n.stats = undefined;
    }
  }));
}

// Rendezvous (highest random weight) hashing: every node gets a score for
// this chunk and the top scores win. Adding or removing a node only moves
// the chunks whose winners change, and no table of assignments is needed.
export function rank(chunkId: string, exclude: Set<string> = new Set()): Node[] {
  return nodes
    .filter((n) => n.healthy && !exclude.has(n.id))
    .map((n) => ({ n, s: createHash("sha1").update(`${chunkId}|${n.id}`).digest().readUInt32BE(0) }))
    .sort((a, b) => b.s - a.s)
    .map((x) => x.n);
}

export class NodeError extends Error {
  constructor(public node: string, public status: number, public corrupt = false) {
    super(`${node}: ${status}${corrupt ? " (checksum mismatch)" : ""}`);
  }
}

export async function putChunk(nodeId: string, id: string, data: Uint8Array) {
  const n = byId.get(nodeId)!;
  const r = await fetch(`${n.url}/chunks/${id}`, { method: "PUT", body: data as unknown as BodyInit, signal: AbortSignal.timeout(15000) });
  if (r.status !== 201) throw new NodeError(nodeId, r.status);
}

export async function getChunk(nodeId: string, id: string): Promise<Buffer> {
  const n = byId.get(nodeId);
  if (!n) throw new NodeError(nodeId, 0);
  const r = await fetch(`${n.url}/chunks/${id}`, { signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new NodeError(nodeId, r.status, r.headers.get("x-corrupt") === "1");
  return Buffer.from(await r.arrayBuffer());
}

export async function hasChunk(nodeId: string, id: string): Promise<boolean> {
  const n = byId.get(nodeId);
  if (!n) return false;
  const r = await fetch(`${n.url}/chunks/${id}`, { method: "HEAD", signal: AbortSignal.timeout(5000) });
  if (r.status === 503) throw new NodeError(nodeId, 503);
  return r.ok;
}

export async function deleteChunk(nodeId: string, id: string) {
  const n = byId.get(nodeId);
  if (!n) return;
  const r = await fetch(`${n.url}/chunks/${id}`, { method: "DELETE", signal: AbortSignal.timeout(5000) });
  if (!r.ok && r.status !== 404) throw new NodeError(nodeId, r.status);
}

export async function listChunks(nodeId: string): Promise<Record<string, number>> {
  const n = byId.get(nodeId)!;
  const r = await fetch(`${n.url}/chunks`, { signal: AbortSignal.timeout(10000) });
  if (!r.ok) throw new NodeError(nodeId, r.status);
  return (await r.json()) as Record<string, number>;
}

export async function admin(nodeId: string, path: string, body: unknown = {}) {
  const n = byId.get(nodeId);
  if (!n) throw new NodeError(nodeId, 404);
  const r = await fetch(`${n.url}${path}`, {
    method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" },
    signal: AbortSignal.timeout(60000),
  });
  return { status: r.status, body: await r.json().catch(() => ({})) };
}
