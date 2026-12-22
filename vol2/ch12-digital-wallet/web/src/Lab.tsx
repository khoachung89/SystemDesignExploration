import { useEffect, useState } from "react";
import { api, post, vnd } from "./api";

type Chaos = { gateway: { crash_after_step: number }; shards: { fail_rate: number; delay_ms: number }[] };
type Check = { ok: boolean; checks: { name: string; ok: boolean; detail: string }[]; deposits: number; live_total: number; in_flight: number; open_transfers: number; by_state: Record<string, number> };
type Burst = { n: number; seconds: number; per_sec: number; p50_ms: number; p99_ms: number; errors: number; resend_same: number | null; by_state: Record<string, number>; by_kind: Record<string, number>; frozen: string[] };
type Verify = { shard: number; seq: number; ok: boolean; from_scratch: { events: number; ms: number }; from_snapshot: { events: number; ms: number; snapshot_seq: number } };

export default function Lab() {
  const [chaos, setChaos] = useState<Chaos | null>(null);
  const [crash, setCrash] = useState(0);
  const [fail, setFail] = useState(0);
  const [delay, setDelay] = useState(0);
  const [n, setN] = useState(500);
  const [freeze, setFreeze] = useState(2);
  const [burst, setBurst] = useState<Burst | null>(null);
  const [check, setCheck] = useState<Check | null>(null);
  const [verify, setVerify] = useState<Verify[] | null>(null);
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState("");

  useEffect(() => { api<Chaos>("/api/lab/chaos").then((c) => { setChaos(c); setCrash(c.gateway.crash_after_step); setFail(c.shards[0]?.fail_rate ?? 0); setDelay(c.shards[0]?.delay_ms ?? 0); }).catch(() => {}); }, []);

  const run = async (label: string, f: () => Promise<void>) => {
    setBusy(label); setMsg("");
    try { await f(); } catch (e) { setMsg(`Lỗi: ${(e as Error).message}`); }
    setBusy("");
  };

  return (
    <div className="grid2">
      <section className="card">
        <h2>1. Ví mẫu</h2>
        <p className="muted small">24 ví, mỗi ví 1.000.000 ₫, rải đều trên 3 shard theo băm số ví.</p>
        <div className="row">
          <button disabled={!!busy} onClick={() => run("seed", async () => { await post("/api/lab/seed", { accounts: 24, deposit: 1000000 }); setMsg("Đã tạo 24 ví mẫu"); })}>Tạo ví mẫu</button>
          <button className="danger" disabled={!!busy} onClick={() => run("reset", async () => { await post("/api/lab/reset"); setBurst(null); setCheck(null); setVerify(null); setMsg("Đã xóa sạch dữ liệu"); })}>Xóa sạch</button>
        </div>

        <h2>2. Gây lỗi</h2>
        <label>Gateway "chết" ngay sau khi shard ghi xong một bước: {Math.round(crash * 100)}%
          <input type="range" min={0} max={0.6} step={0.05} value={crash} onChange={(e) => setCrash(Number(e.target.value))} /></label>
        <label>Shard trả lỗi 503: {Math.round(fail * 100)}%
          <input type="range" min={0} max={0.6} step={0.05} value={fail} onChange={(e) => setFail(Number(e.target.value))} /></label>
        <label>Thêm độ trễ mỗi lệnh ở shard: {delay} ms
          <input type="range" min={0} max={50} step={1} value={delay} onChange={(e) => setDelay(Number(e.target.value))} /></label>
        <p className="muted small">Mức gateway chỉ áp cho bản gateway nhận yêu cầu này. Chạy hai bản thì bấm vài lần để cả hai cùng nhận.</p>
        <button disabled={!!busy} onClick={() => run("chaos", async () => { setChaos(await post<Chaos>("/api/lab/chaos", { crash_after_step: crash, shard_fail_rate: fail, shard_delay_ms: delay })); setMsg("Đã áp mức lỗi"); })}>Áp dụng</button>
        {chaos && <p className="small muted">Đang chạy: gateway {Math.round(chaos.gateway.crash_after_step * 100)}% · shard {chaos.shards.map((s) => `${Math.round(s.fail_rate * 100)}%/${s.delay_ms}ms`).join(", ")}</p>}

        <h2>3. Bắn hàng loạt</h2>
        <label>Số lần chuyển: {n}<input type="range" min={50} max={3000} step={50} value={n} onChange={(e) => setN(Number(e.target.value))} /></label>
        <label>Khóa ngẫu nhiên {freeze} ví trước (để có lần chuyển phải hoàn)<input type="range" min={0} max={6} value={freeze} onChange={(e) => setFreeze(Number(e.target.value))} /></label>
        <p className="muted small">16 luồng cùng lúc, mỗi lần chuyển gửi hai lần với cùng khóa.</p>
        <button className="primary" disabled={!!busy} onClick={() => run("burst", async () => setBurst(await post<Burst>("/api/lab/burst", { n, concurrency: 16, double: true, freeze })))}>{busy === "burst" ? "Đang bắn…" : "Bắn"}</button>
        {burst && (
          <div className="result">
            <p><b>{burst.n}</b> lần trong {burst.seconds}s ({burst.per_sec}/giây) · p50 {burst.p50_ms} ms · p99 {burst.p99_ms} ms</p>
            <p className="small">Cùng shard {burst.by_kind.local ?? 0}, khác shard {burst.by_kind.cross ?? 0} · gửi lại ra đúng lần cũ: {burst.resend_same}/{burst.n}</p>
            <p className="small">Ngay khi bắn xong: {Object.entries(burst.by_state).map(([k, v]) => `${k} ${v}`).join(", ")}</p>
            {burst.frozen.length > 0 && <p className="small muted">Ví bị khóa: {burst.frozen.join(", ")}</p>}
          </div>
        )}
        {msg && <p className="msg">{msg}</p>}
      </section>

      <section className="card">
        <h2>4. Kiểm tra sổ sách</h2>
        <div className="row">
          <button className="primary" disabled={!!busy} onClick={() => run("check", async () => setCheck(await api<Check>("/api/lab/check")))}>{busy === "check" ? "Đang kiểm…" : "Kiểm tra bất biến"}</button>
          <button disabled={!!busy} onClick={() => run("snap", async () => { const r = await post<{ shard: number; seq: number; bytes: number }[]>("/api/lab/snapshot"); setMsg(`Đã chụp: ${r.map((x) => `shard ${x.shard} tại #${x.seq} (${Math.round(x.bytes / 1024)} KB)`).join(", ")}`); })}>Chụp trạng thái</button>
          <button disabled={!!busy} onClick={() => run("verify", async () => setVerify(await post<Verify[]>("/api/lab/verify")))}>Dựng lại và so</button>
        </div>
        {check && (
          <>
            <p className={check.ok ? "ok big" : "bad big"}>{check.ok ? "Mọi bất biến đều đúng" : "Có bất biến sai"}</p>
            <ul className="checks">
              {check.checks.map((c) => <li key={c.name} className={c.ok ? "ok" : "bad"}>{c.ok ? "✓" : "✗"} {c.name}<div className="small muted">{c.detail}</div></li>)}
            </ul>
            <p className="small">Tổng nạp {vnd(check.deposits)} · tổng số dư {vnd(check.live_total)} · đang trên đường {vnd(check.in_flight)} · {check.open_transfers} lần chuyển đang dở</p>
            <p className="small muted">{Object.entries(check.by_state).map(([k, v]) => `${k} ${v}`).join(" · ")}</p>
          </>
        )}
        {verify && (
          <table>
            <thead><tr><th>Shard</th><th>Tới #</th><th>Từ đầu</th><th>Từ bản chụp</th><th></th></tr></thead>
            <tbody>
              {verify.map((v) => (
                <tr key={v.shard}>
                  <td>{v.shard}</td><td>{v.seq}</td>
                  <td>{v.from_scratch.events} sự kiện, {v.from_scratch.ms} ms</td>
                  <td>{v.from_snapshot.snapshot_seq ? `bản chụp #${v.from_snapshot.snapshot_seq} + ${v.from_snapshot.events} sự kiện, ${v.from_snapshot.ms} ms` : "chưa có bản chụp"}</td>
                  <td className={v.ok ? "ok" : "bad"}>{v.ok ? "khớp" : "LỆCH"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <h3>Thử thêm ngoài giao diện</h3>
        <ul className="small">
          <li>Tắt hẳn một shard (<code>docker compose kill shard-1</code>) giữa lúc bắn, rồi bật lại. Các lần chuyển chạm shard đó đứng lại rồi tự đi tiếp.</li>
          <li>Tắt một gateway. Gateway còn lại nhặt saga dở dang và giữ ghế bộ chiếu.</li>
          <li>Sửa trực tiếp một dòng sự kiện bằng psql: bị trigger chặn.</li>
        </ul>
      </section>
    </div>
  );
}
