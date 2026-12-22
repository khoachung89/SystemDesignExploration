export type Link = {
  code: string;
  short_url: string;
  url: string;
  strategy: "counter" | "hash" | "alias";
  redirect: 301 | 302;
  expires_at: string | null;
  created_at: string;
  clicks: number;
  reused?: boolean;
  attempts?: number;
};

export type LinkStats = Link & {
  per_minute: { minute: string; n: number }[];
  referrers: { referrer: string; n: number }[];
  stream_length: number | null;
};

export type ServiceStats = {
  node: string;
  counters: Record<string, number>;
  links: number;
  counted_clicks: number;
  stream_length: number | null;
  stream_lag: number | null;
  settings: { cache_ttl_s: number; negative_ttl_s: number; edge_max_age_s: number; create_limit_per_min: number };
};

export type HitResult = {
  n: number;
  status: Record<string, number>;
  app_cache: Record<string, number>;
  edge_cache: Record<string, number>;
  served_by: Record<string, number>;
  ms: { p50: number | null; p95: number | null; max: number | null };
};

export type CollisionResult = {
  n: number;
  hash_length: number;
  space: number;
  used: number;
  attempts_histogram: Record<string, number>;
  failed: number;
  ms: number;
};

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api/${path}`, {
    ...init,
    headers: { "content-type": "application/json", ...(init?.headers ?? {}) },
    cache: "no-store",
  });
  if (res.status === 204) return undefined as T;
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error ?? body.detail ?? `HTTP ${res.status}`);
  return body as T;
}
