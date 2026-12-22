"use client";
import { useEffect, useState } from "react";
import { api, post } from "@/lib/api";

const STRATS = [
  { id: "naive", vi: "Đọc rồi ghi (sai)" },
  { id: "pessimistic", vi: "Khoá dòng (FOR UPDATE)" },
  { id: "optimistic", vi: "Lạc quan (version)" },
  { id: "atomic", vi: "Điều kiện trong UPDATE" },
];

interface Race { strategy: string; requests: number; rooms_left_before: number; nights: number; succeeded: number; sold_out: number; gave_up: number; retries: number; cap: number; reserved_after: number; oversold: number; ms_total: number; ms_p50: number; ms_p95: number }
interface Double { copies: number; created: number; replayed: number; reserved_before: number; reserved_after: number; bookings_with_this_id: number }
interface Shard { shard: number; hotels: { id: number; name: string }[]; reservations: Record<string, number>; nights_oversold: number }

export default function Lab() {
  const [requests, setRequests] = useState(50);
  const [left, setLeft] = useState(1);
  const [nights, setNights] = useState(1);
  const [races, setRaces] = useState<Race[]>([]);
  const [busy, setBusy] = useState(false);
  const [dbl, setDbl] = useState<Double | null>(null);
  const [mode, setMode] = useState({ fail_pct: 0, delay_ms: 0 });
  const [ttl, setTtl] = useState(120);
  const [sweep, setSweep] = useState<string>("");
  const [shards, setShards] = useState<Shard[]>([]);
  const [audit, setAudit] = useState<{ ok: boolean } | null>(null);

  async function refresh() {
    const s = await api<Shard[]>("/api/shards");
    if (Array.isArray(s.body)) setShards(s.body);
    setAudit((await api<{ ok: boolean }>("/api/audit")).body);
  }
  useEffect(() => {
    refresh();
    api<{ pending_ttl_s: number }>("/api/lab/settings").then((r) => setTtl(r.body.pending_ttl_s));
    api<typeof mode>("/api/payments/admin/mode").then((r) => r.status === 200 && setMode(r.body));
  }, []);

  async function runRace(strategies: string[]) {
    setBusy(true);
    const out: Race[] = [];
    for (const s of strategies) {
      const r = await post<Race>("/api/lab/race", { strategy: s, requests, rooms_left: left, nights });
      out.push(r.body);
      setRaces([...out]);
    }
    setBusy(false);
    refresh();
  }

  return (
    <>
      <h1>Phòng thí nghiệm</h1>
      <p className="sub">Các thí nghiệm chạy trên một khách sạn thử riêng, không hiện trong tìm kiếm.</p>

      <h2>1. Nhiều người tranh phòng cuối cùng</h2>
      <div className="panel">
        <div className="row">
          <label>Số yêu cầu cùng lúc<input type="number" min={1} max={200} value={requests} onChange={(e) => setRequests(Number(e.target.value))} /></label>
          <label>Phòng còn lại<input type="number" min={0} max={11} value={left} onChange={(e) => setLeft(Number(e.target.value))} /></label>
          <label>Số đêm<input type="number" min={1} max={5} value={nights} onChange={(e) => setNights(Number(e.target.value))} /></label>
          <button disabled={busy} onClick={() => runRace(STRATS.map((s) => s.id))}>Chạy cả 4 cách</button>
          {STRATS.map((s) => <button key={s.id} className="ghost" disabled={busy} onClick={() => runRace([s.id])}>{s.vi}</button>)}
        </div>
        {races.length > 0 && (
          <table style={{ marginTop: 12 }}>
            <thead><tr><th>Cách giữ phòng</th><th className="num">Đặt được</th><th className="num">Hết phòng</th><th className="num">Bỏ cuộc</th><th className="num">Thử lại</th><th className="num">Đã giữ / tối đa</th><th>Bán lố</th><th className="num">p50 / p95 ms</th></tr></thead>
            <tbody>
              {races.map((r) => (
                <tr key={r.strategy}>
                  <td>{STRATS.find((s) => s.id === r.strategy)?.vi}</td>
                  <td className="num">{r.succeeded}</td><td className="num">{r.sold_out}</td><td className="num">{r.gave_up}</td><td className="num">{r.retries}</td>
                  <td className="num">{r.reserved_after} / {r.cap}</td>
                  <td>{r.oversold > 0 ? <span className="tag bad">lố {r.oversold} phòng</span> : <span className="tag good">không</span>}</td>
                  <td className="num">{r.ms_p50} / {r.ms_p95}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <p className="muted">Kỳ vọng: số người đặt được đúng bằng số phòng còn lại. Mức "tối đa" đã cộng phần bán vượt cho phép.</p>
      </div>

      <h2>2. Một người bấm gửi nhiều lần</h2>
      <div className="panel">
        <button onClick={async () => setDbl((await post<Double>("/api/lab/double-submit", { copies: 10 })).body)}>Gửi cùng một đặt phòng 10 lần cùng lúc</button>
        {dbl && (
          <div className="msg info">
            {dbl.created} lần tạo mới, {dbl.replayed} lần nhận lại bản cũ. Phòng đã giữ: {dbl.reserved_before} → {dbl.reserved_after}.
            Số bản ghi có mã này: {dbl.bookings_with_this_id}.
          </div>
        )}
      </div>

      <h2>3. Bên thanh toán chậm hoặc lỗi</h2>
      <div className="panel row">
        <label>% bị từ chối<input type="number" min={0} max={100} value={mode.fail_pct} onChange={(e) => setMode({ ...mode, fail_pct: Number(e.target.value) })} /></label>
        <label>Độ trễ (ms)<input type="number" min={0} max={30000} step={500} value={mode.delay_ms} onChange={(e) => setMode({ ...mode, delay_ms: Number(e.target.value) })} /></label>
        <button onClick={async () => setMode((await post<typeof mode>("/api/payments/admin/mode", mode)).body)}>Áp dụng</button>
        <span className="muted">Dịch vụ đặt phòng chờ tối đa 2 giây. Đặt độ trễ 3000 để thấy kết quả "chưa biết".</span>
      </div>

      <h2>4. Giữ phòng hết hạn</h2>
      <div className="panel row">
        <label>Giữ phòng chưa thanh toán (giây)<input type="number" min={5} max={3600} value={ttl} onChange={(e) => setTtl(Number(e.target.value))} /></label>
        <button className="ghost" onClick={async () => setTtl((await post<{ pending_ttl_s: number }>("/api/lab/settings", { pending_ttl_s: ttl })).body.pending_ttl_s)}>Lưu</button>
        <button onClick={async () => { const r = await post<Record<string, number | string>>("/api/lab/sweep"); setSweep(`kiểm ${r.body.checked}, hết hạn ${r.body.expired}, đối chiếu thành đã trả ${r.body.reconciled_paid}, bỏ qua ${r.body.skipped}`); refresh(); }}>Dọn ngay</button>
        {sweep && <span>{sweep}</span>}
      </div>

      <h2>5. Shard và kiểm tra sổ sách</h2>
      <div className="panel">
        <p>
          Kiểm tra: số phòng đã giữ mỗi đêm có khớp với tổng các đặt phòng đang giữ không?{" "}
          {audit && (audit.ok ? <span className="tag good">khớp</span> : <span className="tag bad">lệch</span>)}{" "}
          <button className="ghost" onClick={refresh}>Kiểm lại</button>
        </p>
        <table>
          <thead><tr><th>Shard</th><th>Khách sạn</th><th className="num">Chờ</th><th className="num">Đã trả</th><th className="num">Huỷ</th><th className="num">Hết hạn</th><th className="num">Đêm bán lố</th></tr></thead>
          <tbody>
            {shards.map((s) => (
              <tr key={s.shard}>
                <td>{s.shard}</td>
                <td>{s.hotels.map((h) => `#${h.id} ${h.name}`).join(", ")}</td>
                <td className="num">{s.reservations.pending}</td><td className="num">{s.reservations.paid}</td>
                <td className="num">{s.reservations.cancelled}</td><td className="num">{s.reservations.expired}</td>
                <td className="num">{s.nights_oversold}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="muted">Đêm bán lố gồm cả khách sạn thử: sau khi chạy cách "đọc rồi ghi" sẽ thấy số này tăng.</p>
      </div>
    </>
  );
}
