export type Rendition = {
  height: number; width: number; kbps_target: number; segments: number;
  bytes: number; avg_bps: number; peak_bps: number; encode_s?: number; speed?: number;
};
export type Video = {
  id: number; title: string; description: string; channel: string; status: string;
  raw_key: string; size_bytes: number; duration_s: number | null; width: number | null;
  height: number | null; has_audio: boolean | null; views: number; views_pending: number;
  error: string | null; created_at: string; uploaded_at: string | null; ready_at: string | null;
  renditions: { ladder?: Rendition[]; storyboard?: { tiles: number; step_s: number } | null } | [];
  urls: { master: string; thumb: string; storyboard: string } | null;
};
export type Task = {
  name: string; deps: string[]; status: string; attempts: number; worker: string | null;
  queued_at: string | null; started_at: string | null; finished_at: string | null;
  output: Record<string, unknown>; error: string | null;
};

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const r = await fetch(path, { ...init, headers: { "content-type": "application/json", ...(init?.headers || {}) } });
  if (!r.ok) {
    let msg = `${r.status}`;
    try { const b = await r.json(); msg = b.detail || b.error || msg; } catch { /* not json */ }
    throw new Error(msg);
  }
  return r.status === 204 ? (undefined as T) : r.json();
}

export const api = {
  list: (mine?: string) => call<{ items: Video[] }>(`/api/videos${mine ? `?mine=${encodeURIComponent(mine)}` : ""}`),
  get: (id: number) => call<{ video: Video; tasks: Task[] }>(`/api/videos/${id}`),
  create: (b: { title: string; description: string; channel: string; filename: string; size: number }) =>
    call<{ video: Video; upload: { start_url: string; parts_base: string; part_size: number } }>("/api/videos", {
      method: "POST", body: JSON.stringify(b),
    }),
  view: (id: number) => call<{ pending: number }>(`/api/videos/${id}/view`, { method: "POST" }),
  retry: (id: number) => call(`/api/videos/${id}/retry`, { method: "POST" }),
  remove: (id: number) => call(`/api/videos/${id}`, { method: "DELETE" }),
  pipeline: () => call<any>("/api/pipeline"),
};

export function fmtTime(s: number | null | undefined) {
  if (s == null) return "–";
  const m = Math.floor(s / 60), sec = Math.floor(s % 60);
  return `${m}:${String(sec).padStart(2, "0")}`;
}
export function fmtBytes(n: number) {
  if (n >= 1 << 30) return `${(n / (1 << 30)).toFixed(2)} GB`;
  if (n >= 1 << 20) return `${(n / (1 << 20)).toFixed(1)} MB`;
  if (n >= 1 << 10) return `${(n / (1 << 10)).toFixed(0)} KB`;
  return `${n} B`;
}
export const fmtKbps = (bps: number) => `${Math.round(bps / 1000)} kbit/s`;
