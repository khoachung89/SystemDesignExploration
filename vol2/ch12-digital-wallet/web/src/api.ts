export type Account = { account: string; shard: number; owner: string; balance: number; frozen: boolean; last_seq: number };
export type Lag = { shard: number; projected: number; head: number | null; behind: number | null };
export type Step = { step: string; outcome: string; reason: string | null; at: string };
export type Transfer = {
  id: string; from: string; to: string; amount: number; kind: "local" | "cross"; state: string;
  reason: string | null; tries: number; steps: Step[]; created_at: string; ms: number | null;
};
export type Ev = { shard: number; seq: number; kind: string; body: Record<string, unknown>; at: string };
export type History = { shard: number; seq: number; kind: string; delta: number; balance_after: number; transfer_id: string | null; at: string };

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const r = await fetch(path, init);
  const text = await r.text();
  let body: unknown = text;
  try { body = JSON.parse(text); } catch { /* lỗi dạng chữ */ }
  if (!r.ok) throw new Error(typeof body === "string" && body ? body : `HTTP ${r.status}`);
  return body as T;
}

export function post<T>(path: string, body?: unknown, key?: string): Promise<T> {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (key) headers["Idempotency-Key"] = key;
  return api<T>(path, { method: "POST", headers, body: JSON.stringify(body ?? {}) });
}

export const newKey = () => crypto.randomUUID();
export const vnd = (n: number) => `${n.toLocaleString("vi-VN")} ₫`;
export const time = (s: string) => new Date(s).toLocaleTimeString("vi-VN");

export const STATE: Record<string, string> = {
  started: "đang trừ ví nguồn", debited: "đã trừ, đang cộng ví đích", refunding: "đích từ chối, đang hoàn",
  done: "xong", refunded: "đã hoàn lại", failed: "bị từ chối",
};
export const KIND: Record<string, string> = {
  opened: "mở ví", deposited: "nạp", withdrawn: "rút", debited: "trừ (chuyển đi)", credited: "cộng (nhận về)",
  refunded: "hoàn lại", moved: "chuyển trong shard", frozen_set: "khóa/mở khóa",
};
export const STEP: Record<string, string> = { move: "chuyển", debit: "trừ nguồn", credit: "cộng đích", refund: "hoàn nguồn" };
export const SHARD_COLORS = ["#7a3e8f", "#2f8f7e", "#c27b2c", "#3f6fb5"];
