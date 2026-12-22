export type Channel = "push" | "sms" | "email";
export interface Meta {
  events: Record<string, { category: string; channels: Channel[]; vars: string[] }>;
  channels: Channel[]; categories: string[]; caps_per_hour: Record<string, number>;
}
export interface Device { id: number; platform: string; token: string; active: boolean }
export interface User {
  id: number; name: string; email: string | null; phone: string | null; locale: string;
  devices: Device[]; prefs: Record<string, boolean>;
}
export interface Notification {
  id: string; user_id: number; user_name: string; channel: Channel; category: string; event: string;
  recipient: string | null; title: string; body: string; status: string; attempts: number; error: string | null;
  created_at: string; sent_at: string | null; delivered_at: string | null; opened_at: string | null;
}
export interface Detail extends Notification { events: { at: string; status: string; detail: string | null }[] }
export interface QueueStat { waiting: number; in_flight: number; dead: number; stream_len: number }
export interface Stats {
  by_status: { channel: Channel; status: string; n: number }[];
  queues: Record<Channel, QueueStat>; delayed: number;
  latency: { channel: Channel; p50_ms: string; p95_ms: string }[];
}
export interface ProviderCfg { fail_rate: number; latency_ms: number; rate_per_s: number; down: boolean }
export interface ProviderCounters { accepted: number; failed_503: number; throttled_429: number; rejected_4xx: number; duplicates_ignored: number }
export interface Providers { config: Record<Channel, ProviderCfg>; stats: Record<Channel, ProviderCounters> }
export interface InboxMsg { id: string; channel: Channel; to: string; title: string; body: string; at: string }
export interface NotifyResult { request_id: string; results: { user_id: number; channel: Channel; recipient: string | null; outcome: string; id?: string }[] }

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const r = await fetch(path, init);
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(body.error ?? `HTTP ${r.status}`);
  return body as T;
}
export const send = <T,>(method: string, path: string, body: unknown = {}) =>
  api<T>(path, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
