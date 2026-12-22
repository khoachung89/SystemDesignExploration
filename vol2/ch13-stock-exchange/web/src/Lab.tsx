import { useEffect, useState } from "react";
import { api, post, dong, STATUS, reason, type Check } from "./api";

type Burst = {
  orders: number; concurrency: number; seconds: number; per_second: number; p50_ms: number; p90_ms: number; p99_ms: number; max_ms: number;
  statuses: Record<string, number>; reasons: Record<string, number>; retried: number;
  group_commit?: { fsyncs: number; commands: number; avg_batch: number; fsync_on: boolean };
};
type Bots = { rate: number; sent: number; errors: number };
type Stats = { cursor: number; trades: number; orders: number; candles: number; rejections: number; leader: boolean; batches: number };

export function Lab() {
  const [n, setN] = useState(3000);
  const [conc, setConc] = useState(16);
  const [burst, setBurst] = useState<Burst | null>(null);
  const [busy, setBusy] = useState("");
  const [checks, setChecks] = useState<{ ok: boolean; checks: Check[] } | null>(null);
  const [bots, setBots] = useState<Bots | null>(null);
  const [rep, setRep] = useState<Stats | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    const load = () => {
      api<Bots>("/api/lab/bots").then(setBots).catch(() => {});
      api<Stats>("/api/history/stats").then(setRep).catch(() => {});
    };
    load();
    const t = setInterval(load, 1500);
    return () => clearInterval(t);
  }, []);
  const run = async (label: string, f: () => Promise<void>) => {
    setBusy(label); setErr("");
    try { await f(); } catch (e) { setErr(String((e as Error).message)); } finally { setBusy(""); }
  };
  return (
    <>
      <section className="card">
        <h3>1. Bắn một loạt lệnh</h3>
        <p className="muted">Lệnh giới hạn ngẫu nhiên quanh giá khớp gần nhất, từ 20 tài khoản, đi qua đúng đường của người dùng thật: kiểm tra rủi ro ở cổng, gửi tới máy chính, ghi nhật ký, khớp.</p>
        <div className="row">
          <label>Số lệnh <input type="number" value={n} onChange={(e) => setN(+e.target.value)} /></label>
          <label>Gửi song song <input type="number" value={conc} onChange={(e) => setConc(+e.target.value)} /></label>
          <button className="primary" disabled={!!busy} onClick={() => run("burst", async () => setBurst(await post<Burst>("/api/lab/burst", { n, concurrency: conc })))}>
            {busy === "burst" ? "Đang bắn…" : "Bắn"}</button>
        </div>
        {burst && (
          <>
            <div className="kv">
              <div><span>Tốc độ</span><b>{dong(Math.round(burst.per_second))} lệnh/giây</b></div>
              <div><span>Độ trễ p50 / p90 / p99 / lớn nhất</span><b>{burst.p50_ms.toFixed(1)} / {burst.p90_ms.toFixed(1)} / {burst.p99_ms.toFixed(1)} / {burst.max_ms.toFixed(1)} ms</b></div>
              {burst.group_commit && <div><span>Ghi nhóm (group commit)</span><b>{dong(burst.group_commit.commands)} lệnh trong {dong(burst.group_commit.fsyncs)} lần fsync, trung bình {burst.group_commit.avg_batch.toFixed(1)} lệnh/lần</b></div>}
              <div><span>Phải gửi lại</span><b>{burst.retried} lệnh</b></div>
            </div>
            <p className="small">{Object.entries(burst.statuses).map(([k, v]) => `${STATUS[k] ?? k}: ${v}`).join(" · ")}</p>
            {Object.keys(burst.reasons).length > 0 && <p className="small muted">{Object.entries(burst.reasons).map(([k, v]) => `${reason(k)}: ${v}`).join(" · ")}</p>}
          </>
        )}
      </section>
      <section className="card">
        <h3>2. Kiểm tra sổ sách</h3>
        <p className="muted">Tiền và cổ phiếu được bảo toàn, sổ lệnh không chéo, máy dự phòng có đúng "dấu vân tay" trạng thái như máy chính, và kho báo cáo đã ghi đủ mọi giao dịch.</p>
        <button disabled={!!busy} onClick={() => run("check", async () => setChecks(await api("/api/lab/check")))}>{busy === "check" ? "Đang kiểm tra…" : "Kiểm tra"}</button>
        {checks && (
          <ul className="checks">{checks.checks.map((c) => <li key={c.name} className={c.ok ? "good" : "bad"}>{c.ok ? "✓" : "✗"} {c.name} <span className="muted small">{c.detail}</span></li>)}</ul>
        )}
      </section>
      <section className="card">
        <h3>3. Robot giao dịch</h3>
        <p className="muted">Một robot tạo lập thị trường cho mỗi mã (đặt cả mua lẫn bán quanh giá) và vài robot mua bán chủ động, cho sổ lệnh luôn có hàng.</p>
        <div className="row">
          {[0, 5, 15, 50, 150].map((r) => (
            <button key={r} className={bots?.rate === r ? "on" : ""} onClick={() => run("bots", async () => setBots(await post<Bots>("/api/lab/bots", { rate: r })))}>
              {r === 0 ? "Dừng" : `${r} lệnh/giây`}</button>
          ))}
          {bots && <span className="muted small">đã gửi {dong(bots.sent)} lệnh, lỗi {bots.errors}</span>}
        </div>
      </section>
      <section className="card">
        <h3>4. Kho báo cáo</h3>
        {rep ? (
          <p className="small">Đã đọc tới sự kiện <b>{dong(rep.cursor)}</b> · {dong(rep.trades)} giao dịch · {dong(rep.orders)} lệnh · {dong(rep.candles)} nến · {dong(rep.rejections)} lệnh bị từ chối · {rep.leader ? "đang là bản ghi duy nhất" : "đang chờ khóa"}</p>
        ) : <p className="muted">Chưa kết nối được.</p>}
        <div className="row">
          <button disabled={!!busy} onClick={() => run("seed", async () => { await post("/api/lab/seed"); })}>Nạp tiền mẫu</button>
          <button className="danger" disabled={!!busy} onClick={() => run("reset", async () => { await post("/api/lab/reset"); setBurst(null); setChecks(null); })}>Xóa sạch và bắt đầu lại</button>
        </div>
      </section>
      {err && <p className="bad">{err}</p>}
    </>
  );
}
