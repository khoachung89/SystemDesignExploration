import { useEffect, useState } from "react";

type Copy = { broker: number; role?: string; leo?: number; hw?: number; start_off?: number; bytes?: number; segments?: number };
type Part = { topic: string; partition: number; replicas: number[]; leader: number; isr: number[]; epoch: number; hw: number | null; copies: Copy[] };
type Broker = { id: number; url: string; alive: boolean; silent_s: number; stats: { produced?: number; fetched?: number } };
type Group = { grp: string; topic: string; generation: number; members: string[]; lag: Record<string, number>; committed: Record<string, number> };
type Shop = { billed: number; duplicates_ignored: number; out_of_order: number; emails: number; produced: number; dead_letters: number };
type Overview = { brokers: Broker[]; partitions: Part[]; groups: Group[]; events: { at: string; text: string }[]; shop: Shop | null };
type Burst = { sent: number; failed: number; acks: string; batch: number; per_sec: number; p50_ms: number; p99_ms: number; retries: number };

const kb = (n?: number) => (n === undefined ? "–" : n < 1024 ? `${n} B` : n < 1 << 20 ? `${(n / 1024).toFixed(0)} KB` : `${(n / (1 << 20)).toFixed(1)} MB`);

function owner(g: Group, p: number): string {
  const n = 6, m = g.members.length;
  if (!m) return "–";
  const per = Math.floor(n / m), extra = n % m;
  let start = 0;
  for (let i = 0; i < m; i++) {
    const size = per + (i < extra ? 1 : 0);
    if (p >= start && p < start + size) return g.members[i].split("-").slice(-1)[0];
    start += size;
  }
  return "–";
}

export default function App() {
  const [o, setO] = useState<Overview>();
  const [err, setErr] = useState("");
  const [bursts, setBursts] = useState<Burst[]>([]);
  const [busy, setBusy] = useState(false);
  const [acks, setAcks] = useState("all");
  const [batch, setBatch] = useState(1);

  const load = () =>
    fetch("/api/overview").then((r) => r.json()).then((d) => { setO(d); setErr(""); }).catch((e) => setErr(String(e)));
  useEffect(() => {
    load();
    const id = setInterval(load, 1500);
    return () => clearInterval(id);
  }, []);

  const act = (id: number, a: "pause" | "resume") => fetch(`/api/brokers/${id}/${a}`, { method: "POST" }).then(load);
  const burst = async () => {
    setBusy(true);
    const r = await fetch("/api/produce", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ count: 500, acks, batch }) });
    if (r.ok) {
      const res: Burst = await r.json();
      setBursts((b) => [res, ...b].slice(0, 6));
    }
    setBusy(false);
  };

  if (!o) return <div className="wrap"><p>Đang tải… {err}</p></div>;
  return (
    <div className="wrap">
      <header>
        <h1>Mạch Tin</h1>
        <p>Hàng đợi tin nhắn phân tán: 3 broker, chủ đề <b>orders</b> chia 6 phân vùng, mỗi phân vùng 3 bản sao</p>
      </header>

      <section className="brokers">
        {o.brokers.map((b) => (
          <div key={b.id} className={`broker ${b.alive ? "up" : "down"}`}>
            <div className="name">Broker {b.id}</div>
            <div className="state">{b.alive ? "đang sống" : `im lặng ${Math.round(b.silent_s)} giây`}</div>
            <div className="small">dẫn {o.partitions.filter((p) => p.leader === b.id).length} phân vùng · nhận {b.stats.produced ?? 0} tin</div>
            {b.alive ? <button onClick={() => act(b.id, "pause")}>Tạm dừng</button> : <button onClick={() => act(b.id, "resume")}>Chạy lại</button>}
          </div>
        ))}
      </section>

      <section>
        <h2>Phân vùng</h2>
        <table>
          <thead>
            <tr><th>#</th><th>Leader</th><th>Epoch</th><th>HW</th>{[1, 2, 3].map((b) => <th key={b}>Broker {b}: LEO</th>)}<th>Dung lượng</th></tr>
          </thead>
          <tbody>
            {o.partitions.map((p) => (
              <tr key={p.partition} className={p.leader < 0 ? "offline" : ""}>
                <td>{p.partition}</td>
                <td>{p.leader < 0 ? "không có" : p.leader}</td>
                <td>{p.epoch}</td>
                <td>{p.hw ?? "–"}</td>
                {[1, 2, 3].map((b) => {
                  const c = p.copies.find((x) => x.broker === b);
                  const cls = !c ? "none" : b === p.leader ? "lead" : p.isr.includes(b) ? "sync" : "behind";
                  return <td key={b} className={cls}>{c?.leo ?? "–"}{c && p.hw !== null && c.leo !== undefined && c.leo < p.hw ? ` (−${p.hw - c.leo})` : ""}</td>;
                })}
                <td>{kb(p.copies.find((c) => c.broker === p.leader)?.bytes)} · {p.copies.find((c) => c.broker === p.leader)?.segments ?? "–"} file</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="legend"><span className="lead">leader</span> <span className="sync">bản sao đồng bộ (ISR)</span> <span className="behind">bị tụt lại</span></p>
      </section>

      <div className="cols">
        <section>
          <h2>Nhóm đọc</h2>
          {o.groups.map((g) => (
            <div key={g.grp} className="group">
              <h3>{g.grp} <small>thế hệ {g.generation} · {g.members.length} thành viên · còn {Object.values(g.lag).reduce((a, b) => a + b, 0)} tin chưa đọc</small></h3>
              <div className="lanes">
                {Array.from({ length: 6 }, (_, p) => (
                  <div key={p} className="lane">
                    <b>{p}</b>
                    <span>{owner(g, p)}</span>
                    <small>đã xác nhận {g.committed[p] ?? 0}</small>
                  </div>
                ))}
              </div>
            </div>
          ))}
          {o.shop && (
            <div className="shop">
              <h3>Cửa hàng mẫu</h3>
              <div className="nums">
                <div><b>{o.shop.produced}</b>đơn đã gửi</div>
                <div><b>{o.shop.billed}</b>đơn đã tính tiền</div>
                <div><b>{o.shop.duplicates_ignored}</b>tin trùng đã bỏ qua</div>
                <div className={o.shop.out_of_order ? "bad" : ""}><b>{o.shop.out_of_order}</b>lần sai thứ tự</div>
                <div className={o.shop.dead_letters ? "warn" : ""}><b>{o.shop.dead_letters}</b>tin hỏng đưa vào hàng chờ lỗi</div>
                <div><b>{o.shop.emails}</b>email biên nhận</div>
              </div>
            </div>
          )}
        </section>

        <section>
          <h2>Thử gửi 500 tin</h2>
          <div className="form">
            <label>acks <select value={acks} onChange={(e) => setAcks(e.target.value)}><option>0</option><option>1</option><option>all</option></select></label>
            <label>mỗi lần gửi <select value={batch} onChange={(e) => setBatch(Number(e.target.value))}>{[1, 10, 50, 200].map((n) => <option key={n}>{n}</option>)}</select> tin</label>
            <button disabled={busy} onClick={burst}>{busy ? "Đang gửi…" : "Gửi"}</button>
          </div>
          <table className="bursts">
            <thead><tr><th>acks</th><th>lô</th><th>tin/giây</th><th>p50</th><th>p99</th><th>lỗi</th><th>thử lại</th></tr></thead>
            <tbody>
              {bursts.map((b, i) => (
                <tr key={i}><td>{b.acks}</td><td>{b.batch}</td><td>{b.per_sec}</td><td>{b.p50_ms} ms</td><td>{b.p99_ms} ms</td><td>{b.failed}</td><td>{b.retries}</td></tr>
              ))}
            </tbody>
          </table>
          <h2>Diễn biến</h2>
          <ul className="events">
            {o.events.map((e, i) => <li key={i}><time>{new Date(e.at).toLocaleTimeString("vi-VN")}</time> {e.text}</li>)}
          </ul>
        </section>
      </div>
    </div>
  );
}
