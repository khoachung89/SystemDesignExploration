"use client";
import Link from "next/link";
import { use, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { api, isoDay, post, vnd, type HotelDetail, type Reservation } from "@/lib/api";

export default function HotelPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const sp = useSearchParams();
  const [from, setFrom] = useState(sp.get("from") ?? isoDay(7));
  const [to, setTo] = useState(sp.get("to") ?? isoDay(9));
  const [hotel, setHotel] = useState<HotelDetail | null>(null);
  const [err, setErr] = useState("");
  const [pick, setPick] = useState<number | null>(null);

  async function load() {
    const r = await api<HotelDetail & { error?: string }>(`/api/hotels/${id}?from=${from}&to=${to}`);
    if (r.status !== 200) { setErr(r.body.error ?? "lỗi"); setHotel(null); return; }
    setErr(""); setHotel(r.body);
  }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, [id]);

  return (
    <>
      <p><Link href="/">← Tìm phòng</Link></p>
      {err && <div className="msg err">{err}</div>}
      {hotel && (
        <>
          <h1>{hotel.name}</h1>
          <p className="sub">
            <span className="stars">{"★".repeat(hotel.stars)}</span> · {hotel.city} · nằm ở shard {hotel.shard} ·
            bộ nhớ đệm: <span className={`tag ${hotel.cache === "hit" ? "good" : "warn"}`}>{hotel.cache}</span> ·
            trả lời bởi <span className="mono">{hotel.served_by}</span>
          </p>
          <div className="panel row">
            <label>Nhận phòng<input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
            <label>Trả phòng<input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
            <button className="ghost" onClick={load}>Xem lại</button>
          </div>
          {hotel.rooms.map((r) => (
            <div className="panel" key={r.room_type_id}>
              <div className="row" style={{ justifyContent: "space-between" }}>
                <div>
                  <strong>{r.name}</strong> <span className="muted">· tối đa {r.capacity} người</span>
                  <div>{vnd(r.price_vnd)} cho {r.nights.length} đêm · {r.left > 0 ? `còn bán được ${r.left} phòng` : "hết phòng"}</div>
                </div>
                <button disabled={r.left === 0} onClick={() => setPick(r.room_type_id)}>Đặt phòng này</button>
              </div>
              <table style={{ marginTop: 10 }}>
                <thead><tr><th>Đêm</th><th className="num">Phòng thật</th><th className="num">Được bán (+vượt)</th><th className="num">Đã giữ</th><th className="num">Giá</th></tr></thead>
                <tbody>
                  {r.nights.map((n) => (
                    <tr key={n.night}>
                      <td>{n.night}</td><td className="num">{n.total}</td><td className="num">{n.cap}</td>
                      <td className="num">{n.reserved}</td><td className="num">{vnd(n.price_vnd)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {pick === r.room_type_id && <BookingForm hotel={hotel} roomTypeId={r.room_type_id} onDone={load} />}
            </div>
          ))}
        </>
      )}
    </>
  );
}

function BookingForm({ hotel, roomTypeId, onDone }: { hotel: HotelDetail; roomTypeId: number; onDone: () => void }) {
  // The id is made once, when the form appears. Every send of this form,
  // including a double click or a retry after a network error, carries it.
  const [bookingId] = useState(() => crypto.randomUUID());
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [rooms, setRooms] = useState(1);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string; res?: Reservation } | null>(null);

  async function submit(times: number) {
    setBusy(true);
    const body = { id: bookingId, hotel_id: hotel.id, room_type_id: roomTypeId, check_in: hotel.from, check_out: hotel.to, rooms, guest_name: name, guest_email: email };
    const all = await Promise.all(Array.from({ length: times }, () => post<Reservation & { error?: string }>("/api/reservations", body)));
    const created = all.filter((a) => a.status === 201).length;
    const first = all.find((a) => a.status < 300);
    if (first) {
      setResult({ ok: true, res: first.body, text: times > 1 ? `Gửi ${times} lần: ${created} lần tạo mới, ${times - created} lần nhận lại đặt phòng cũ.` : first.body.replayed ? "Đặt phòng này đã có, trả lại bản cũ." : "Đã giữ phòng. Thanh toán để xác nhận." });
      onDone();
    } else {
      setResult({ ok: false, text: all[0].body.error ?? `lỗi ${all[0].status}` });
    }
    setBusy(false);
  }

  return (
    <div className="panel" style={{ marginTop: 12, background: "var(--accent-soft)" }}>
      <div className="row">
        <label>Họ tên<input value={name} onChange={(e) => setName(e.target.value)} /></label>
        <label>Email<input value={email} onChange={(e) => setEmail(e.target.value)} /></label>
        <label>Số phòng<input type="number" min={1} max={5} value={rooms} onChange={(e) => setRooms(Number(e.target.value))} /></label>
        <button disabled={busy} onClick={() => submit(1)}>Giữ phòng</button>
        <button className="ghost" disabled={busy} onClick={() => submit(3)}>Bấm 3 lần cùng lúc</button>
      </div>
      <p className="muted mono">mã đặt phòng (idempotency key): {bookingId}</p>
      {result && (
        <div className={`msg ${result.ok ? "ok" : "err"}`}>
          {result.text} {result.res && <Link href={`/bookings?email=${encodeURIComponent(result.res.guest_email)}`}>Xem và thanh toán →</Link>}
        </div>
      )}
    </div>
  );
}
