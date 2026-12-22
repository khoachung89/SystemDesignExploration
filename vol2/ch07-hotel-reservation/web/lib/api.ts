export interface RoomOffer { room_type_id: number; name: string; capacity: number; left: number; price_vnd: number }
export interface HotelHit { id: number; name: string; city: string; stars: number; shard: number; rooms: RoomOffer[] }
export interface Night { night: string; total: number; cap: number; reserved: number; left: number; price_vnd: number }
export interface HotelRoom extends RoomOffer { nights: Night[] }
export interface HotelDetail { id: number; name: string; city: string; stars: number; shard: number; from: string; to: string; rooms: HotelRoom[]; cache: "hit" | "miss"; served_by: string }
export interface Reservation {
  id: string; hotel_id: number; room_type_id: number; check_in: string; check_out: string; rooms: number;
  guest_name: string; guest_email: string; amount_vnd: number; status: "pending" | "paid" | "cancelled" | "expired";
  strategy: string; pay_attempt: number; last_pay_result: string | null; created_at: string; shard: number;
  replayed?: boolean; ms?: number;
}

export async function api<T>(path: string, init?: RequestInit): Promise<{ status: number; body: T }> {
  const res = await fetch(path, { ...init, headers: { "content-type": "application/json", ...(init?.headers ?? {}) }, cache: "no-store" });
  const text = await res.text();
  let body: unknown = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = { error: text }; }
  return { status: res.status, body: body as T };
}

export const post = <T,>(path: string, data?: unknown) => api<T>(path, { method: "POST", body: JSON.stringify(data ?? {}) });

export const vnd = (n: number) => new Intl.NumberFormat("vi-VN").format(n) + " ₫";

export function isoDay(offset: number): string {
  return new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
}

export const STATUS_VI: Record<Reservation["status"], string> = {
  pending: "Chờ thanh toán",
  paid: "Đã thanh toán",
  cancelled: "Đã huỷ",
  expired: "Hết hạn giữ phòng",
};
