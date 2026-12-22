export type Item = { text: string; score: number };
export type SuggestResult = {
  items: Item[];
  version?: number;
  shard?: number;
  steps?: number;
  took_us?: number;
  // filled in by the client
  ms: number;
  cache: string;
};
export type Pipeline = {
  snapshot: { version: number; built_at: number; total: number; starts: string[]; took_ms: number } | null;
  versions: number[];
  distinct_queries: number;
  total_searches: number;
  stream_length: number;
  waiting_in_stream: number;
  last_aggregate: Record<string, string>;
  build_every_s: number;
  half_life_h: number;
  min_count: number;
  shards: number;
};
export type ShardStat = { shard: number; version?: number; queries?: number; nodes?: number; lookups?: number; builds?: number; last_build_ms?: number; routed: number; error?: string };
export type GatewayStats = { cache_hits: number; cache_misses: number; cache_entries: number; cache_ttl_s: number; version?: number; starts?: string[]; shards: ShardStat[] };

async function json<T>(path: string, init?: RequestInit): Promise<T> {
  const r = await fetch(path, { headers: { "content-type": "application/json" }, ...init });
  if (!r.ok) throw new Error(`${r.status} ${await r.text()}`);
  return r.json() as Promise<T>;
}

export async function suggest(q: string, signal: AbortSignal): Promise<SuggestResult> {
  const t0 = performance.now();
  const r = await fetch(`/api/suggest?q=${encodeURIComponent(q)}&limit=10`, { signal });
  if (!r.ok) throw new Error(`${r.status} ${await r.text()}`);
  const body = await r.json();
  return { ...body, ms: performance.now() - t0, cache: r.headers.get("x-cache") ?? "" };
}

export const api = {
  search: (q: string, times = 1) => json<{ logged: number; q: string }>("/api/search", { method: "POST", body: JSON.stringify({ q, times }) }),
  pipeline: () => json<Pipeline>("/api/pipeline"),
  trending: () => json<Item[]>("/api/trending?limit=15"),
  gateway: () => json<GatewayStats>("/api/suggest/stats"),
  rebuild: () => json<Record<string, unknown>>("/api/rebuild", { method: "POST" }),
  blocklist: () => json<string[]>("/api/blocklist"),
  block: (term: string, blocked: boolean) => json("/api/blocklist", { method: "POST", body: JSON.stringify({ term, blocked }) }),
  reset: () => json("/api/reset", { method: "POST" }),
  clearCache: () => json("/api/suggest/cache/clear", { method: "POST" }),
};
