// Thin client for the API behind the load balancer. Every call is recorded
// with the headers that show how the system answered it: which API replica,
// cache hit or miss, and which database node.

declare global {
  interface Window {
    __APP_CONFIG__?: { apiBase?: string };
  }
}

export const API_BASE = (window.__APP_CONFIG__?.apiBase ?? "").replace(/\/$/, "");

export interface Post {
  id: number;
  author: string;
  content: string;
  status: "pending" | "processed";
  word_count: number | null;
  created_at: string;
  processed_at: string | null;
}

export interface Info {
  instance: string;
  version: string;
  uptime_seconds: number;
  database: { primary: string; replica: string; replica_lag_seconds?: number };
  cache: { status: string; hits: number; misses: number };
  queue: { status: string; length: number; pending: number };
}

export interface CallRecord {
  at: number;
  method: string;
  path: string;
  status: number;
  ms: number;
  servedBy: string;
  cache: string;
  source: string;
}

type Listener = (r: CallRecord) => void;
const listeners = new Set<Listener>();
export function onCall(fn: Listener) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export async function call<T>(method: string, path: string, body?: unknown, quiet = false): Promise<T> {
  const token = localStorage.getItem("ch01.token");
  const started = performance.now();
  const res = await fetch(API_BASE + path, {
    method,
    headers: {
      ...(body ? { "Content-Type": "application/json" } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const rec: CallRecord = {
    at: Date.now(),
    method,
    path,
    status: res.status,
    ms: Math.round(performance.now() - started),
    servedBy: res.headers.get("X-Served-By") ?? "?",
    cache: res.headers.get("X-Cache") ?? "",
    source: res.headers.get("X-Data-Source") ?? "",
  };
  if (!quiet) listeners.forEach((l) => l(rec));
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as { error?: string }).error ?? `HTTP ${res.status}`);
  return data as T;
}

/** Like call(), but returns only which replica answered. */
export async function whoAnswers(): Promise<string> {
  const res = await fetch(API_BASE + "/api/info");
  return res.headers.get("X-Served-By") ?? "?";
}
