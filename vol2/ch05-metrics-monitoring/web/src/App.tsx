import { useEffect, useState } from "react";
import Chart, { fmt } from "./Chart";
import { getJSON, send } from "./api";

type Target = { url: string; job: string; instance: string; last_seen: string; up: number | null };
type Rule = {
  id: number; name: string; expr: string; op: string; threshold: number; for_s: number; severity: string;
  summary: string; enabled: boolean; last_error: string | null; eval_ms: number | null; pending: number; firing: number;
};
type Alert = { rule: string; severity: string; labels: Record<string, string>; state: string; value: number; active_since: string; firing_since: string | null };
type Notice = { id: number; at: string; channel: string; rule: string; status: string; count: number; text: string };
type Silence = { id: number; matchers: Record<string, string>; comment: string; ends_at: string };
type Block = { min_t: number; max_t: number; resolution: string; series: number; samples: number; bytes: number; file: string };
type Overview = {
  targets: Target[]; rules: Rule[]; alerts: Alert[]; silences: Silence[]; notifications: Notice[];
  queue: { length?: number; lag?: number | null; pending?: number | null; consumers?: number; error?: string };
  tsdb: { head_series?: number; head_samples?: number; known_series?: number; bytes_per_sample?: number; wal_bytes?: number; blocks?: Block[] | null; out_of_order?: number; too_old?: number; wal_replayed_records?: number; error?: string };
  suppressed: number; notifications_total: number;
  fleet: { Name: string; Service: string; Mode: string; Port: number }[];
};

const TABS = ["Tổng quan", "Truy vấn", "Cảnh báo", "Dịch vụ & sự cố", "Lưu trữ"] as const;
const CHANNEL: Record<string, string> = { pager: "Gọi trực", chat: "Phòng chat", "email-digest": "Email tổng hợp" };
const SEV: Record<string, string> = { page: "gọi ngay", ticket: "tạo việc", info: "để biết" };
const MODES: [string, string][] = [["normal", "Bình thường"], ["slow", "Chậm ×8"], ["errors", "25% lỗi"], ["leak", "Rò bộ nhớ"], ["down", "Sập"]];

const ago = (iso: string) => {
  const s = Math.round((Date.now() - new Date(iso).getTime()) / 1000);
  return s < 60 ? `${s} giây trước` : s < 3600 ? `${Math.round(s / 60)} phút trước` : `${Math.round(s / 3600)} giờ trước`;
};
const kb = (b: number) => (b > 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${(b / 1024).toFixed(1)} KB`);
const hm = (ms: number) => new Date(ms).toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit" });

export default function App() {
  const [tab, setTab] = useState<(typeof TABS)[number]>("Tổng quan");
  const [o, setO] = useState<Overview | null>(null);
  const [err, setErr] = useState("");
  const [tick, setTick] = useState(0);
  const [minutes, setMinutes] = useState(15);

  useEffect(() => {
    const load = () =>
      getJSON<Overview>("/api/overview").then((x) => (setO(x), setErr(""))).catch((e) => setErr(String(e)));
    load();
    const t = setInterval(() => (load(), setTick((n) => n + 1)), 5000);
    return () => clearInterval(t);
  }, []);

  const firing = o?.alerts.filter((a) => a.state === "firing").length ?? 0;
  const down = o?.targets.filter((t) => t.up === 0).length ?? 0;

  return (
    <div className="app">
      <header>
        <div className="brand">
          <span className="pulse" />
          <h1>Nhịp Đo</h1>
          <span className="muted">giám sát số liệu và cảnh báo</span>
        </div>
        <div className="status">
          <span className={firing ? "pill bad" : "pill ok"}>{firing} cảnh báo đang bật</span>
          <span className={down ? "pill bad" : "pill ok"}>{o ? `${o.targets.length - down}/${o.targets.length}` : "–"} instance trả lời</span>
          <span className="pill">{o?.queue.lag ?? "–"} lô chờ ghi</span>
        </div>
      </header>
      <nav>
        {TABS.map((t) => (
          <button key={t} className={t === tab ? "on" : ""} onClick={() => setTab(t)}>{t}</button>
        ))}
        <span className="spacer" />
        {(tab === "Tổng quan" || tab === "Truy vấn") && (
          <select value={minutes} onChange={(e) => setMinutes(+e.target.value)}>
            {[5, 15, 60, 180, 720].map((m) => <option key={m} value={m}>{m < 60 ? `${m} phút` : `${m / 60} giờ`}</option>)}
          </select>
        )}
      </nav>
      {err && <div className="error">{err}</div>}
      <main>
        {tab === "Tổng quan" && <Dashboard minutes={minutes} tick={tick} />}
        {tab === "Truy vấn" && <Explore minutes={minutes} tick={tick} />}
        {tab === "Cảnh báo" && o && <Alerts o={o} />}
        {tab === "Dịch vụ & sự cố" && o && <Fleet o={o} />}
        {tab === "Lưu trữ" && o && <Storage o={o} />}
      </main>
    </div>
  );
}

function Dashboard({ minutes, tick }: { minutes: number; tick: number }) {
  const c = { minutes, tick };
  return (
    <div className="grid">
      <Chart {...c} title="Request mỗi giây theo dịch vụ" query="sum by (job) (rate(http_requests_total[1m]))" />
      <Chart {...c} title="Tỉ lệ lỗi 5xx" unit="%" threshold={0.05}
        query='sum by (job) (rate(http_requests_total{status=~"5.."}[1m])) / sum by (job) (rate(http_requests_total[1m]))' />
      <Chart {...c} title="Độ trễ p95" unit="s" threshold={0.5}
        query="histogram_quantile(0.95, sum by (job, le) (rate(http_request_duration_seconds_bucket[1m])))" />
      <Chart {...c} title="Instance trả lời khi thu thập (1 = có)" query="up" legend={["instance"]} />
      <Chart {...c} title="Bộ nhớ từng instance" unit="MB" threshold={450} query="process_memory_bytes / 1048576" legend={["instance"]} />
      <Chart {...c} title="CPU trung bình theo dịch vụ" unit="%" query="avg by (job) (process_cpu_ratio)" />
    </div>
  );
}

const EXAMPLES = [
  "sum by (job, status) (rate(http_requests_total[1m]))",
  "histogram_quantile(0.99, sum by (job, le) (rate(http_request_duration_seconds_bucket[5m])))",
  "max_over_time(worker_queue_depth[2m])",
  "increase(http_requests_total{job=\"checkout\", status=\"500\"}[5m])",
  "scrape_duration_seconds",
];

function Explore({ minutes, tick }: { minutes: number; tick: number }) {
  const [text, setText] = useState(EXAMPLES[0]);
  const [q, setQ] = useState(EXAMPLES[0]);
  return (
    <div>
      <form className="query" onSubmit={(e) => (e.preventDefault(), setQ(text))}>
        <input value={text} onChange={(e) => setText(e.target.value)} spellCheck={false} />
        <button>Chạy</button>
      </form>
      <div className="examples">
        {EXAMPLES.map((x) => <button key={x} onClick={() => (setText(x), setQ(x))}>{x}</button>)}
      </div>
      <Chart title={q} query={q} minutes={minutes} tick={tick} />
    </div>
  );
}

function Alerts({ o }: { o: Overview }) {
  const [msg, setMsg] = useState("");
  const blank = { name: "", expr: "", op: ">", threshold: 0, for_s: 60, severity: "ticket", summary: "" };
  const [form, setForm] = useState(blank);
  const silence = async (labels: Record<string, string>) => {
    const m = labels.instance ? { instance: labels.instance } : { job: labels.job };
    setMsg((await send("POST", "/api/silences", { matchers: m, minutes: 30, comment: "tắt từ bảng điều khiển" })) ?? `Đã tắt tiếng 30 phút cho ${Object.values(m)[0]}`);
  };
  return (
    <div className="cols">
      <section>
        <h2>Luật cảnh báo</h2>
        <table>
          <thead><tr><th>Tên</th><th>Điều kiện</th><th>Mức</th><th>Trạng thái</th></tr></thead>
          <tbody>
            {o.rules.map((r) => (
              <tr key={r.id} className={r.firing ? "firing" : r.pending ? "pending" : ""}>
                <td><b>{r.name}</b><div className="mono small">{r.expr}</div></td>
                <td className="mono">{r.op} {r.threshold}<div className="muted small">kéo dài {r.for_s}s</div></td>
                <td>{SEV[r.severity]}</td>
                <td>
                  {r.last_error ? <span className="bad">lỗi: {r.last_error}</span> :
                    r.firing ? <b className="bad">{r.firing} đang bật</b> :
                    r.pending ? <span className="warn">{r.pending} đang chờ</span> : <span className="ok">ổn</span>}
                  {r.eval_ms !== null && <div className="muted small">{r.eval_ms.toFixed(1)} ms</div>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <form className="rule-form" onSubmit={async (e) => {
          e.preventDefault();
          const err = await send("POST", "/api/rules", form);
          setMsg(err ?? `Đã thêm luật "${form.name}"`);
          if (!err) setForm(blank);
        }}>
          <h3>Thêm luật</h3>
          <input placeholder="Tên" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          <input className="mono" placeholder="Truy vấn, ví dụ max_over_time(worker_queue_depth[1m])" value={form.expr} onChange={(e) => setForm({ ...form, expr: e.target.value })} />
          <div className="row">
            <select value={form.op} onChange={(e) => setForm({ ...form, op: e.target.value })}><option>&gt;</option><option>&lt;</option></select>
            <input type="number" step="any" value={form.threshold} onChange={(e) => setForm({ ...form, threshold: +e.target.value })} />
            <label>kéo dài <input type="number" value={form.for_s} onChange={(e) => setForm({ ...form, for_s: +e.target.value })} /> giây</label>
            <select value={form.severity} onChange={(e) => setForm({ ...form, severity: e.target.value })}>
              {Object.entries(SEV).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </div>
          <input placeholder="Nội dung, ví dụ {{instance}}: hàng đợi {{value}}" value={form.summary} onChange={(e) => setForm({ ...form, summary: e.target.value })} />
          <button>Thêm</button>
        </form>
        {msg && <div className="note">{msg}</div>}
      </section>
      <section>
        <h2>Đang chờ và đang bật</h2>
        {o.alerts.length === 0 && <p className="muted">Không có gì.</p>}
        {o.alerts.map((a, i) => (
          <div key={i} className={`alert ${a.state}`}>
            <b>{a.rule}</b> <span className="mono small">{Object.entries(a.labels).map(([k, v]) => `${k}=${v}`).join(", ")}</span>
            <div className="small">
              {a.state === "firing" ? `bật ${ago(a.firing_since!)}` : `vượt ngưỡng ${ago(a.active_since)}, chưa đủ lâu`} · giá trị {fmt(a.value)}
              <button className="link" onClick={() => silence(a.labels)}>Tắt tiếng 30 phút</button>
            </div>
          </div>
        ))}
        {o.silences.length > 0 && (
          <>
            <h3>Đang tắt tiếng</h3>
            {o.silences.map((s) => (
              <div key={s.id} className="small">
                {Object.entries(s.matchers).map(([k, v]) => `${k}=${v}`).join(", ")} tới {hm(new Date(s.ends_at).getTime())}
                <button className="link" onClick={() => send("DELETE", `/api/silences/${s.id}`)}>Bỏ</button>
              </div>
            ))}
          </>
        )}
        <h2>Hộp thư thông báo <span className="muted small">({o.notifications_total} đã gửi, {o.suppressed} bị tắt tiếng)</span></h2>
        {o.notifications.map((n) => (
          <div key={n.id} className={`notice ${n.status}`}>
            <span className="chan">{CHANNEL[n.channel] ?? n.channel}</span>
            <span className="muted small">{ago(n.at)}</span>
            <div>{n.text}</div>
          </div>
        ))}
      </section>
    </div>
  );
}

function Fleet({ o }: { o: Overview }) {
  const [busy, setBusy] = useState("");
  const set = async (instance: string, mode: string) => {
    setBusy(instance);
    await send("POST", "/api/chaos", { instance, mode });
    setBusy("");
  };
  const target = (name: string) => o.targets.find((t) => t.instance === name);
  return (
    <div>
      <p className="muted">Mỗi instance là một dịch vụ giả lập. Bấm để làm hỏng nó rồi xem biểu đồ và cảnh báo phản ứng ra sao.</p>
      <div className="fleet">
        {o.fleet.map((f) => {
          const t = target(f.Name);
          return (
            <div key={f.Name} className={`inst ${t?.up === 0 ? "down" : f.Mode !== "normal" ? "sick" : ""}`}>
              <div><b>{f.Name}</b> <span className="muted small">:{f.Port}</span></div>
              <div className="small">
                {t?.up === 1 ? "trả lời khi thu thập" : t?.up === 0 ? "không trả lời" : "chưa có số liệu"} · đăng ký {t ? ago(t.last_seen) : "–"}
              </div>
              <div className="modes">
                {MODES.map(([m, label]) => (
                  <button key={m} disabled={busy === f.Name} className={f.Mode === m ? "on" : ""} onClick={() => set(f.Name, m)}>{label}</button>
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function Storage({ o }: { o: Overview }) {
  const s = o.tsdb;
  const blocks = [...(s.blocks ?? [])].sort((a, b) => b.min_t - a.min_t);
  return (
    <div>
      <div className="nums">
        <div><b>{s.known_series ?? "–"}</b>chuỗi số liệu</div>
        <div><b>{s.head_samples ?? "–"}</b>điểm trong bộ nhớ</div>
        <div><b>{s.bytes_per_sample?.toFixed(2) ?? "–"}</b>byte mỗi điểm (thô: 16)</div>
        <div><b>{s.wal_bytes !== undefined ? kb(s.wal_bytes) : "–"}</b>nhật ký ghi trước</div>
        <div><b>{o.queue.length ?? "–"}</b>tin trong hàng đợi</div>
        <div><b>{o.queue.lag ?? "–"}</b>tin chưa ghi</div>
        <div><b>{(s.out_of_order ?? 0) + (s.too_old ?? 0)}</b>điểm bị bỏ (cũ/sai thứ tự)</div>
      </div>
      <h2>Các khối trên đĩa</h2>
      <table>
        <thead><tr><th>Độ phân giải</th><th>Thời gian</th><th>Chuỗi</th><th>Điểm</th><th>Dung lượng</th><th>Byte/điểm</th></tr></thead>
        <tbody>
          {blocks.map((b) => (
            <tr key={b.file}>
              <td>{b.resolution === "raw" ? "thô" : "gộp 1 phút"}</td>
              <td>{hm(b.min_t)} – {hm(b.max_t)}</td>
              <td>{b.series}</td><td>{b.samples}</td><td>{kb(b.bytes)}</td>
              <td>{(b.bytes / Math.max(1, b.samples)).toFixed(2)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {blocks.length === 0 && <p className="muted">Chưa có khối nào: dữ liệu vẫn đang ở bộ nhớ và nhật ký ghi trước.</p>}
    </div>
  );
}
