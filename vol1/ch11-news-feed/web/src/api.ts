export interface User { id: number; name: string; handle: string; color: string; followers: number; following: number }
export interface Config { mode: "push" | "pull" | "hybrid"; celebrity_threshold: number; feed_len: number; chunk_size: number; feed_ttl_s: number }
export interface Meta {
  users: User[]; bots: number; warm_bots: number; edges: { follower: number; followee: number }[];
  config: Config; celebrity: number; host: string;
}
export interface FeedItem {
  id: number; body: string; ts: number; likes: number; liked: boolean;
  author: { id: number; name: string; handle: string; color: string };
}
export interface FeedDebug {
  mode: string; pushed_authors: number; pulled_authors: number; pulled_ids: number[]; rebuilt: number | null;
  post_cache_misses: number; ms: number; ms_cached_feed: number; ms_pull: number; ms_hydrate: number;
}
export interface Feed { items: FeedItem[]; next_cursor: string | null; debug: FeedDebug }
export interface FanoutEntry {
  post: number; author: number; followers: number; writes: number; chunks: number; ms: number; skipped: string | null; mode: string;
}
export interface Stats {
  counters: Record<string, number>; read_p50: number; read_p95: number; reads_sampled: number;
  queue_waiting: number; queue_in_flight: number; redis_memory: string; redis_keys: number; warm_bots: number;
  fanout_log: FanoutEntry[];
}
export interface ReadBench { n: number; p50: number; p95: number; max: number; avg_pulled_authors: number; rebuilds: number; mode: string }

const tokens: Record<number, string> = {};
export let lastServedBy = "";

export async function api<T>(path: string, init: RequestInit = {}, asUser?: number): Promise<T> {
  const headers: Record<string, string> = { ...(init.headers as Record<string, string>) };
  if (asUser !== undefined) headers.authorization = `Bearer ${await token(asUser)}`;
  const r = await fetch(path, { ...init, headers });
  lastServedBy = r.headers.get("x-served-by") ?? lastServedBy;
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(body.detail ?? `HTTP ${r.status}`);
  return body as T;
}

export const post = <T,>(path: string, body: unknown = {}, asUser?: number) =>
  api<T>(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }, asUser);

async function token(uid: number): Promise<string> {
  if (!tokens[uid]) tokens[uid] = (await post<{ token: string }>("/api/login", { user_id: uid })).token;
  return tokens[uid];
}

export const forgetTokens = () => { for (const k of Object.keys(tokens)) delete tokens[Number(k)]; };
