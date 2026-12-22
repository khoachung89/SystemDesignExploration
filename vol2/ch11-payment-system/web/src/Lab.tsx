import { useEffect, useState } from "react";
import { api, post } from "./api";

type Chaos = { create_fail_rate: number; webhook_drop_rate: number; webhook_dup_rate: number; webhook_delay_ms: number; webhook_fail_first: number; settlement_noise: string };
type Consistency = { ok: boolean; checks: Record<string, boolean>; states: Record<string, number>; inbox: Record<string, number>; outbox_todo: number; outbox_dead: number; debit: number; credit: number };

const KNOBS: [keyof Chaos, string, number, number][] = [
  ["create_fail_rate", "Tạo phiên bị lỗi 503", 0, 0.8],
  ["webhook_drop_rate", "Webhook bị mất", 0, 1],
  ["webhook_dup_rate", "Webhook gửi hai lần", 0, 1],
  ["webhook_fail_first", "Lần gửi đầu của mỗi webhook thất bại", 0, 3],
  ["webhook_delay_ms", "Webhook đến trễ (ms)", 0, 5000],
];

export default function Lab() {
  const [chaos, setChaos] = useState<Chaos | null>(null);
  const [stats, setStats] = useState<Record<string, number>>({});
  const [c, setC] = useState<Consistency | null>(null);
  const [n, setN] = useState(200);
  const [busy, setBusy] = useState("");
  const [log, setLog] = useState<string[]>([]);
  const say = (s: string) => setLog((l) => [`${new Date().toLocaleTimeString("vi-VN")}  ${s}`, ...l].slice(0, 20));

  const refresh = () => {
    api<{ chaos: Chaos; stats: Record<string, number> }>("/api/lab/chaos").then((r) => { setChaos(r.chaos); setStats(r.stats); }).catch(() => {});
    api<Consistency>("/api/lab/consistency").then(setC).catch(() => {});
  };
  useEffect(() => { refresh(); const t = setInterval(refresh, 2500); return () => clearInterval(t); }, []);

  async function run(label: string, f: () => Promise<unknown>) {
    setBusy(label);
    try { say(`${label}: ${JSON.stringify(await f())}`); } catch (e) { say(`${label}: lỗi, ${(e as Error).message}`); }
    setBusy(""); refresh();
  }
  const set = (k: keyof Chaos, v: number) => chaos && run("đổi cấu hình", () => post("/api/lab/chaos", { ...chaos, [k]: v }));

  return (
    <main className="lab">
      <section>
        <h2>Làm cổng thanh toán trục trặc</h2>
        {chaos && KNOBS.map(([k, label, min, max]) => {
          const step = max <= 1 ? 0.05 : max <= 3 ? 1 : 100;
          const v = chaos[k] as number;
          return (
            <label key={k} className="knob">
              <span>{label}</span>
              <input type="range" min={min} max={max} step={step} value={v} onChange={(e) => set(k, +e.target.value)} />
              <b>{max <= 1 ? `${Math.round(v * 100)}%` : v}</b>
            </label>
          );
        })}
        <div className="row">
          <button onClick={() => chaos && run("tắt trục trặc", () => post("/api/lab/chaos", {}))}>Tắt hết</button>
          <button onClick={() => run("bật nặng", () => post("/api/lab/chaos", { create_fail_rate: 0.3, webhook_drop_rate: 0.3, webhook_dup_rate: 0.3, webhook_fail_first: 1, webhook_delay_ms: 200 }))}>Bật mức nặng</button>
        </div>
        <p className="muted small">Cổng thanh toán đã đếm: {Object.entries(stats).map(([k, v]) => `${k} ${v}`).join(" · ") || "chưa có gì"}</p>

        <h2>Bắn nhiều lần thanh toán</h2>
        <div className="row">
          <input type="number" value={n} onChange={(e) => setN(+e.target.value)} />
          <button className="primary" disabled={!!busy} onClick={() => run(`bắn ${n}`, () => post("/api/lab/burst", { n, success: 0.8 }))}>Bắn (80% thành công)</button>
          <button disabled={!!busy} onClick={() => run("hoàn 10%", () => post("/api/lab/refund-some?share=0.1"))}>Hoàn tiền 10% đơn</button>
          <button className="danger" disabled={!!busy} onClick={() => run("xóa dữ liệu", () => post("/api/lab/reset"))}>Xóa hết</button>
        </div>
        {busy && <p className="busy">Đang {busy}…</p>}
      </section>

      <section>
        <h2>Sổ sách còn đúng không?</h2>
        {c && <>
          <ul className="checks">{Object.entries(c.checks).map(([k, v]) => <li key={k} className={v ? "ok" : "err"}>{v ? "✓" : "✗"} {k}</li>)}</ul>
          <p>Trạng thái đơn: {Object.entries(c.states).map(([k, v]) => `${k} ${v}`).join(" · ") || "chưa có"}</p>
          <p>Sự kiện nhận được: {c.inbox.webhook ?? 0} qua webhook, {c.inbox.poll ?? 0} do tự hỏi lại cổng TT</p>
          <p>Hàng đợi ghi sổ (outbox): {c.outbox_todo} chưa xử lý, {c.outbox_dead} bỏ cuộc</p>
          <p className="muted small">Đơn mất webhook sẽ ở "chờ người mua trả" khoảng 30 giây, rồi máy chủ tự hỏi cổng thanh toán.</p>
        </>}
      </section>

      <section className="log">
        <h2>Nhật ký</h2>
        {log.map((l, i) => <div key={i}>{l}</div>)}
      </section>
    </main>
  );
}
