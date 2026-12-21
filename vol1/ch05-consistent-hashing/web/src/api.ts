export interface NodeView {
  name: string; url: string; weight: number; in_ring: boolean; up: boolean;
  keys: number; share: number; last_error?: string;
}
export interface Rebalance {
  reason: string; at: string; ring_nodes: string[]; scanned_keys: number; keys_moved: number;
  copies: number; deletes: number; failures: number; duration_ms: number;
}
export interface RingView {
  vnodes: number; replicas: number; mode: "static" | "discovery"; nodes: NodeView[];
  points: { pos: number; node: string }[]; last_rebalance: Rebalance | null;
}
export interface KeyView { key: string; pos: number; owners: string[]; holders: string[] }
export interface Lookup { key: string; hash: string; pos: number; owners: string[] }
export interface SimResult {
  strategy: string; per_node: Record<string, number>; stddev_pct: number; max_over_mean: number;
  moved_on_add_pct: number; moved_on_remove_pct: number; ideal_move_pct: number; lookup_ns: number;
}
export interface SimReport {
  params: { nodes: number; vnodes: number; keys: number };
  results: SimResult[];
  vnode_sweep: { vnodes: number; stddev_pct: number; points: number }[];
}

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const r = await fetch(path, init);
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(body.error ?? `HTTP ${r.status}`);
  return body as T;
}

const PALETTE = ["#2f6fde", "#e0782f", "#1f9a6a", "#b5408f", "#7a5bd6", "#c9a400", "#17a2b8", "#8c564b"];
export function colorOf(node: string, all: string[]): string {
  const i = [...all].sort().indexOf(node);
  return i < 0 ? "#999" : PALETTE[i % PALETTE.length];
}
