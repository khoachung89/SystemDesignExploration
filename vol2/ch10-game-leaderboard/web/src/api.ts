export type Row = { rank: number; player_id: number; name: string; points: number };
export type Top = { month: string; players: number; rows: Row[]; micros: number };
export type Rank = { month: string; rank: number | null; points?: number; players?: number; neighbors: Row[] };
export type Player = { id: number; name: string };

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = { ...(init.headers as Record<string, string>) };
  if (typeof init.body === "string") headers["content-type"] = "application/json";
  const res = await fetch(path, { ...init, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? `${res.status} ${res.statusText}`);
  return data as T;
}
export const post = <T,>(path: string, body: unknown = {}) => api<T>(path, { method: "POST", body: JSON.stringify(body) });
export const num = (n: number) => n.toLocaleString("vi-VN");
