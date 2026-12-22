export interface Config {
  paused: number; default_delay_ms: number; max_depth: number; max_pages_per_host: number;
  fetch_timeout_ms: number; max_bytes: number;
}
export interface HostRow {
  host: string; fetched: number; stored: number; duplicate: number; robots: number; other: number;
  avg_ms: number | null; queued: number; busy: boolean; ready_in_ms: number | null; urls_seen: number; capped: number;
}
export interface Status {
  config: Config; stats: Record<string, number>; frontier_total: number; pages_per_s: number;
  bloom_fpr: number; hosts: HostRow[];
}
export interface CrawlEvent { url: string; outcome: string; status: number | null; ms: number; depth: number; worker: string; at: number }
export interface Page {
  url: string; host: string; depth: number; status: number | null; outcome: string; title: string | null;
  duplicate_of: string | null; links_found: number; fetch_ms: number; worker: string; fetched_at: string;
}
export interface PoliteHost {
  host: string; requests: number; min_gap_ms: number | null; expected_delay_ms: number; too_fast: number;
  statuses: Record<string, number>;
}

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const r = await fetch(path, init);
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(body.detail ?? `HTTP ${r.status}`);
  return body as T;
}

export const post = <T,>(path: string, body: unknown = {}) =>
  api<T>(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
