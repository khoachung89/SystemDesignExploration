export type Level = { price: number; qty: number; orders: number };
export type SymStats = { last: number; volume: number; trades: number };
export type BookMsg = { bids: Level[]; asks: Level[]; stats: SymStats };
export type Trade = { eseq: number; ts: number; symbol: string; price: number; qty: number; buyer: string; seller: string; aggressor: string };
export type MD = { seq: number; role: string; books: Record<string, BookMsg>; trades: Trade[] | null };
export type Sym = { code: string; name: string; base: number; tick: number; band_lo: number; band_hi: number; last: number; bid: number; ask: number };
export type Order = { id: number; symbol: string; side: string; price: number; qty: number; left: number; tif: string; ts: number };
export type Account = { id: string; cash: number; cash_held: number; pos: Record<string, number>; pos_held: Record<string, number> };
export type HistOrder = { id: number; symbol: string; side: string; price: number; qty: number; filled: number; tif: string; status: string; reason: string | null; created: string };
export type Candle = { minute: string; open: number; high: number; low: number; close: number; volume: number; trades: number };
export type Check = { name: string; ok: boolean; detail: string };
export type OrderResp = { order_id?: number; status: string; reason?: string; tries: number; latency_us: number; client_id: string; price?: number };

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const r = await fetch(path, init);
  const text = await r.text();
  let body: unknown = text;
  try { body = JSON.parse(text); } catch { /* lỗi dạng chữ */ }
  if (!r.ok && !(body && typeof body === "object" && "status" in body)) {
    const msg = body && typeof body === "object" && "error" in body ? String((body as { error: unknown }).error) : `HTTP ${r.status}`;
    throw new Error(msg);
  }
  return body as T;
}

export function post<T>(path: string, body?: unknown): Promise<T> {
  return api<T>(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body ?? {}) });
}

export const dong = (n: number) => n.toLocaleString("vi-VN");
export const clock = (ns: number) => new Date(ns / 1e6).toLocaleTimeString("vi-VN");

export const STATUS: Record<string, string> = {
  resting: "đang chờ khớp", filled: "khớp hết", partially_filled: "khớp một phần, phần còn lại đang chờ",
  partially_filled_rest_canceled: "khớp một phần, phần còn lại bị hủy", canceled: "bị hủy", rejected: "bị từ chối",
  duplicate: "trùng mã lệnh, giữ lệnh cũ", open: "đang chờ khớp", error: "lỗi",
};
export const REASON: Record<string, string> = {
  self_trade: "tự khớp với lệnh của chính mình", ioc_remainder: "IOC: phần không khớp ngay bị hủy", user: "người dùng hủy",
  insufficient_cash: "không đủ tiền", insufficient_shares: "không đủ cổ phiếu", off_tick: "sai bước giá",
};
export const reason = (r?: string | null) => (r ? REASON[r] ?? r : "");
