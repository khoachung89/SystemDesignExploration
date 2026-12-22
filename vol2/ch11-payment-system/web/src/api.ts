export type Product = { id: string; name: string; price: number; seller: string; seller_id: string };
export type Checkout = {
  id: string; idem_key: string; buyer: string; amount: number; status: string; failure: string | null;
  psp_session: string | null; pay_url: string | null; create_tries: number; created_at: string; paid_at: string | null;
};
export type Entry = { account: string; debit: number; credit: number };
export type Txn = { ref: string; kind: string; memo: string; created_at: string; entries: Entry[] };
export type Detail = Checkout & {
  orders: { seller_id: string; name: string; amount: number }[];
  events: { event_id: string; type: string; source: string; effect: string; received_at: string }[];
  refunds: { id: string; amount: number; status: string }[];
  ledger: Txn[];
};

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const r = await fetch(path, init);
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(body.error ?? body.detail ?? `HTTP ${r.status}`);
  return body as T;
}

export function post<T>(path: string, body?: unknown, key?: string): Promise<T> {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (key) headers["Idempotency-Key"] = key;
  return api<T>(path, { method: "POST", headers, body: body === undefined ? undefined : JSON.stringify(body) });
}

export const vnd = (n: number) => `${n.toLocaleString("vi-VN")} ₫`;
export const time = (s: string) => new Date(s).toLocaleTimeString("vi-VN");

export const STATUS: Record<string, string> = {
  created: "đang chờ cổng thanh toán", pending: "chờ người mua trả", succeeded: "đã trả",
  failed: "thất bại", refunded: "đã hoàn", partially_refunded: "hoàn một phần",
};

export const ACCOUNT: Record<string, string> = {
  psp_clearing: "Cổng TT còn giữ", bank: "Ngân hàng", psp_fees: "Phí cổng TT", commission: "Hoa hồng sàn",
};
export const acct = (id: string) => ACCOUNT[id] ?? id.replace("seller:", "Người bán ");
