import { useEffect, useState } from "react";
import { ALGORITHMS, PATTERNS, resetCounters, runPattern, type Shot } from "./traffic";

const KEYS = [
  { value: "", label: "Ẩn danh (theo IP, ×1)" },
  { value: "demo-free", label: "demo-free (gói free, ×2)" },
  { value: "demo-pro", label: "demo-pro (gói pro, ×5)" },
];

const WINDOW_MS = 5000; // must match the demo rules in rules.toml

type Results = Record<string, Shot[]>;

interface RulesInfo {
  instance: string;
  config: {
    on_redis_error: string;
    rules: { name: string; path_prefix: string; algorithm: string; limit: number; window_ms?: number; rate_per_sec?: number }[];
    plans: Record<string, { multiplier: number }>;
  };
}

export default function App() {
  const [apiKey, setApiKey] = useState("");
  const [pattern, setPattern] = useState(PATTERNS[0].key);
  const [selected, setSelected] = useState<string[]>(ALGORITHMS.map((a) => a.key));
  const [results, setResults] = useState<Results>({});
  const [running, setRunning] = useState<string>("");
  const [rules, setRules] = useState<RulesInfo | null>(null);

  useEffect(() => {
    fetch("/admin/rules").then((r) => (r.ok ? r.json() : null)).then(setRules).catch(() => setRules(null));
  }, []);

  const p = PATTERNS.find((x) => x.key === pattern)!;

  // One algorithm at a time: a browser keeps only ~6 connections per site, and the
  // leaky bucket holds requests open, so running all at once would skew the timing.
  const runAll = async () => {
    setResults({});
    for (const a of ALGORITHMS.filter((x) => selected.includes(x.key))) {
      setRunning(a.key);
      await resetCounters();
      const shots: Shot[] = [];
      await runPattern(a.route, apiKey, p.schedule(WINDOW_MS), (s) => {
        shots.push(s);
        setResults((r) => ({ ...r, [a.key]: [...shots] }));
      });
    }
    setRunning("");
  };

  const toggle = (k: string) =>
    setSelected((s) => (s.includes(k) ? s.filter((x) => x !== k) : [...s, k]));

  return (
    <div className="page">
      <header>
        <h1>Chương 4 · Giới hạn tốc độ (rate limiter)</h1>
        <p className="lead">
          Cùng một mẫu lưu lượng, gửi lần lượt qua 5 thuật toán. Mọi route demo có chung ngân sách trung bình
          1 request/giây (5 request / 5 giây), nhưng mỗi thuật toán phản ứng khác nhau.
        </p>
      </header>

      <section className="card controls">
        <label>
          Ai gọi
          <select value={apiKey} onChange={(e) => setApiKey(e.target.value)}>
            {KEYS.map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}
          </select>
        </label>
        <div className="patterns">
          {PATTERNS.map((x) => (
            <button key={x.key} className={x.key === pattern ? "active" : ""} onClick={() => setPattern(x.key)} title={x.hint}>
              {x.title}
            </button>
          ))}
        </div>
        <div className="algos">
          {ALGORITHMS.map((a) => (
            <label key={a.key} className="check">
              <input type="checkbox" checked={selected.includes(a.key)} onChange={() => toggle(a.key)} />
              {a.title}
            </label>
          ))}
        </div>
        <button className="primary" disabled={!!running || selected.length === 0} onClick={runAll}>
          {running ? `Đang chạy: ${ALGORITHMS.find((a) => a.key === running)?.title}…` : "Chạy"}
        </button>
        <span className="muted">{p.hint}</span>
      </section>

      <section className="card">
        <div className="legend">
          <span><i className="dot allowed" /> cho qua</span>
          <span><i className="dot delayed" /> xếp hàng rồi cho qua (gạch = thời gian chờ)</span>
          <span><i className="dot denied" /> 429 Too Many Requests</span>
          <span><i className="dot error" /> lỗi khác</span>
        </div>
        {ALGORITHMS.filter((a) => selected.includes(a.key)).map((a) => (
          <Row key={a.key} title={a.title} sub={a.short} shots={results[a.key] ?? []} durationMs={p.durationMs} active={running === a.key} />
        ))}
      </section>

      <section className="card">
        <h2>Luật đang áp dụng</h2>
        {!rules ? (
          <p className="muted">Không đọc được /admin/rules.</p>
        ) : (
          <>
            <p className="muted">
              Gateway trả lời: {rules.instance} · Redis lỗi thì: <b>{rules.config.on_redis_error === "allow" ? "cho qua (fail open)" : "chặn 503 (fail closed)"}</b> ·
              Hệ số theo gói: {Object.entries(rules.config.plans).map(([k, v]) => `${k} ×${v.multiplier}`).join(", ")}
            </p>
            <table>
              <thead><tr><th>Luật</th><th>Đường dẫn</th><th>Thuật toán</th><th>Tham số (gói ×1)</th></tr></thead>
              <tbody>
                {rules.config.rules.map((r) => (
                  <tr key={r.name}>
                    <td>{r.name}</td>
                    <td><code>{r.path_prefix}</code></td>
                    <td>{r.algorithm}</td>
                    <td>
                      {r.rate_per_sec
                        ? `sức chứa ${r.limit}, ${r.rate_per_sec}/giây`
                        : `${r.limit} request / ${(r.window_ms ?? 0) / 1000} giây`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
      </section>
    </div>
  );
}

function Row({ title, sub, shots, durationMs, active }: { title: string; sub: string; shots: Shot[]; durationMs: number; active: boolean }) {
  const W = 900, H = 46, pad = 8;
  const end = Math.max(durationMs, ...shots.map((s) => s.doneAt));
  const x = (ms: number) => pad + (ms / end) * (W - 2 * pad);
  const count = (o: Shot["outcome"]) => shots.filter((s) => s.outcome === o).length;
  const instances = new Set(shots.map((s) => s.instance).filter(Boolean));

  return (
    <div className={`row ${active ? "running" : ""}`}>
      <div className="row-title">
        <b>{title}</b>
        <small className="muted">{sub}</small>
        <small>
          <span className="ok">{count("allowed") + count("delayed")} qua</span> · <span className="no">{count("denied")} bị chặn</span>
          {count("delayed") > 0 && <> · {count("delayed")} phải chờ</>}
        </small>
        {instances.size > 1 && <small className="muted">{instances.size} gateway chia chung bộ đếm</small>}
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="timeline" role="img" aria-label={`Dòng thời gian ${title}`}>
        <line x1={pad} x2={W - pad} y1={H / 2} y2={H / 2} className="axis" />
        {Array.from({ length: Math.floor(end / 1000) + 1 }, (_, i) => (
          <g key={i}>
            <line x1={x(i * 1000)} x2={x(i * 1000)} y1={H / 2 - 4} y2={H / 2 + 4} className="axis" />
            <text x={x(i * 1000)} y={H - 2} className="tick">{i}s</text>
          </g>
        ))}
        {shots.map((s, i) => (
          <g key={i}>
            {s.outcome === "delayed" && <line x1={x(s.sentAt)} x2={x(s.sentAt + s.delayMs)} y1={H / 2 - 9} y2={H / 2 - 9} className="wait" />}
            <circle cx={x(s.outcome === "delayed" ? s.sentAt + s.delayMs : s.sentAt)} cy={H / 2 - (s.outcome === "denied" ? -8 : 9)} r={5} className={s.outcome}>
              <title>
                {`gửi lúc ${(s.sentAt / 1000).toFixed(2)}s → ${s.status}` +
                  (s.delayMs ? `, chờ ${s.delayMs} ms` : "") +
                  (s.remaining ? `, còn lại ${s.remaining}` : "") +
                  (s.retryAfter ? `, thử lại sau ${s.retryAfter}s` : "") +
                  (s.instance ? ` · ${s.instance}` : "")}
              </title>
            </circle>
          </g>
        ))}
      </svg>
    </div>
  );
}
