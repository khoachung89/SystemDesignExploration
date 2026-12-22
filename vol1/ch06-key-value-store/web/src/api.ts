export type Clock = Record<string, number>;

export interface Member { name: string; heartbeat: number; alive: boolean; age_ms: number }
export interface Stats {
  memtable_keys: number; sstables: number; sstable_keys: number[] | null; wal_bytes: number;
  bloom_skips: number; bloom_false_pos: number; flushes: number; compactions: number;
}
export interface Status {
  name: string; down: boolean; blocked: string[]; members: Member[]; storage: Stats; keys: number;
  hints: Record<string, number>; quorum: { n: number; r: number; w: number };
}
export interface Replica { node: string; hint_for?: string; ok: boolean; ms: number; error?: string }
export interface Sibling { value: string; clock: Clock; clock_text: string; deleted?: boolean; ts: number }
export interface ReadResult {
  key: string; found: boolean; siblings: Sibling[] | null; context: Clock; intended: string[];
  r: number; ok: boolean; replicas: Replica[]; coordinator: string; error?: string;
}
export interface WriteResult {
  key: string; clock: Clock; intended: string[]; w: number; acks: number; ok: boolean;
  replicas: Replica[]; coordinator: string; error?: string;
}
export interface Event { at: string; kind: string; text: string; node?: string }
export interface AEReport {
  peer: string; same_root: boolean; hashes_compared: number; buckets: number[];
  pulled: number; pushed: number; error?: string;
}

/** Calls one node directly (nginx forwards /n/<node>/...). Non-2xx answers still carry JSON. */
export async function call<T>(node: string, path: string, init?: RequestInit): Promise<{ status: number; body: T }> {
  const r = await fetch(`/n/${node}${path}`, init);
  const body = (await r.json().catch(() => ({ error: `HTTP ${r.status}` }))) as T;
  return { status: r.status, body };
}

export const post = (body: unknown): RequestInit => ({
  method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
});
