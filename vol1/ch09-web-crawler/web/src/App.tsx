import { useCallback, useEffect, useState } from "react";
import { api, post, type CrawlEvent, type Page, type PoliteHost, type Status } from "./api";

const OUTCOMES = ["", "stored", "duplicate", "robots", "redirect", "error", "not_html", "too_big"];
const LABEL: Record<string, string> = {
  stored: "đã lưu", duplicate: "trùng nội dung", robots: "robots cấm", redirect: "chuyển hướng",
  error: "lỗi", not_html: "không phải HTML", too_big: "quá lớn",
};
const CLS: Record<string, string> = { stored: "ok", duplicate: "warn", robots: "muted", error: "no", too_big: "no" };

export default function App() {
  const [status, setStatus] = useState<Status | null>(null);
  const [events, setEvents] = useState<CrawlEvent[]>([]);
  const [polite, setPolite] = useState<PoliteHost[]>([]);
  const [pages, setPages] = useState<Page[]>([]);
  const [outcome, setOutcome] = useState("");
  const [seeds, setSeeds] = useState("");
  const [err, setErr] = useState("");

  const refresh = useCallback(async () => {
    try {
      const [s, e, p, pg] = await Promise.all([
        api<Status>("/api/status"),
        api<CrawlEvent[]>("/api/events"),
        api<{ hosts: PoliteHost[] }>("/api/politeness").catch(() => ({ hosts: [] })),
        api<Page[]>(`/api/pages?limit=40${outcome ? `&outcome=${outcome}` : ""}`),
      ]);
      setStatus(s); setEvents(e); setPolite(p.hosts); setPages(pg); setErr("");
    } catch (x) { setErr(String((x as Error).message)); }
  }, [outcome]);

  useEffect(() => { refresh(); const t = setInterval(refresh, 1000); return () => clearInterval(t); }, [refresh]);

  const act = async (fn: () => Promise<unknown>) => {
    try { await fn(); await refresh(); } catch (x) { setErr(String((x as Error).message)); }
  };
  const setCfg = (k: string, v: number | boolean) => act(() => post("/api/config", { [k]: v }));

  const st = status?.stats ?? {};
  const cfg = status?.config;
  const fetched = Object.entries(st).filter(([k]) => k.startsWith("outcome:")).reduce((a, [, v]) => a + v, 0);

  return (
    <div className="page">
      <h1>Chương 9 · Web crawler</h1>
      <p className="lead">
        Hai crawler cùng lấy việc từ một frontier trong Redis, bò qua sáu "trang web giả" (fakeweb),
        tôn trọng robots.txt, giãn cách theo từng host, lọc URL đã thấy bằng Bloom filter và lọc trang trùng nội dung.
      </p>
      {err && <div className="card no">Lỗi: {err}</div>}

      <div className="card">
        <div className="controls">
          <button className="primary" onClick={() => act(() => post("/api/seed", {}))}>Gieo 6 URL mẫu</button>
          <input style={{ width: 320 }} placeholder="hoặc URL riêng, cách nhau bằng dấu cách"
            value={seeds} onChange={(e) => setSeeds(e.target.value)} />
          <button disabled={!seeds.trim()} onClick={() => act(() => post("/api/seed", { urls: seeds.split(/\s+/).filter(Boolean) }))}>Gieo</button>
          {cfg && (cfg.paused
            ? <button onClick={() => setCfg("paused", false)}>▶ Chạy tiếp</button>
            : <button onClick={() => setCfg("paused", true)}>⏸ Tạm dừng</button>)}
          <button onClick={() => confirm("Xoá toàn bộ frontier, Bloom filter và các trang đã lưu?") && act(() => post("/api/reset"))}>Xoá hết</button>
        </div>
        {cfg && (
          <div className="controls" style={{ marginTop: 10 }}>
            <Num label="Giãn cách mặc định (ms)" value={cfg.default_delay_ms} onSet={(v) => setCfg("default_delay_ms", v)} />
            <Num label="Độ sâu tối đa" value={cfg.max_depth} onSet={(v) => setCfg("max_depth", v)} />
            <Num label="Số URL tối đa mỗi host" value={cfg.max_pages_per_host} onSet={(v) => setCfg("max_pages_per_host", v)} />
            <span className="muted small">Đổi ở đây là crawler đọc ngay, không cần khởi động lại.</span>
          </div>
        )}
      </div>

      <div className="stats">
        <Stat n={fetched} label="trang đã tải" />
        <Stat n={st["outcome:stored"] ?? 0} label="đã lưu (nội dung mới)" />
        <Stat n={st["outcome:duplicate"] ?? 0} label="trùng nội dung" />
        <Stat n={status?.frontier_total ?? 0} label="URL đang chờ trong frontier" />
        <Stat n={st["seen_before"] ?? 0} label="link bỏ qua vì đã thấy (Bloom)" />
        <Stat n={st["outcome:robots"] ?? 0} label="bị robots.txt cấm" />
        <Stat n={status?.pages_per_s ?? 0} label="trang/giây (10 s gần nhất)" />
        <Stat n={status ? Number(status.bloom_fpr.toExponential(1)) : 0} label="xác suất Bloom báo nhầm" />
      </div>

      <div className="grid2">
        <div className="card">
          <h2>Frontier theo host</h2>
          <table>
            <thead><tr><th>Host</th><th>Chờ</th><th>Trạng thái</th><th>Đã thấy</th><th>Lưu</th><th>Trùng</th><th>Robots</th><th>TB ms</th></tr></thead>
            <tbody>
              {status?.hosts.map((h) => (
                <tr key={h.host}>
                  <td><code>{h.host}</code></td>
                  <td>{h.queued}</td>
                  <td className="small">{h.busy ? "đang tải" : h.ready_in_ms ? `chờ ${h.ready_in_ms} ms` : h.queued ? "sẵn sàng" : "—"}</td>
                  <td>{h.urls_seen}{h.capped ? <span className="no"> (+{h.capped} bị chặn)</span> : null}</td>
                  <td>{h.stored}</td><td>{h.duplicate}</td><td>{h.robots}</td><td>{h.avg_ms ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="card">
          <h2>Lịch sự với từng host (đo ở phía fakeweb)</h2>
          <table>
            <thead><tr><th>Host</th><th>Request</th><th>Khoảng cách ngắn nhất</th><th>Yêu cầu</th><th>Quá nhanh</th></tr></thead>
            <tbody>
              {polite.map((p) => (
                <tr key={p.host}>
                  <td><code>{p.host}</code></td><td>{p.requests}</td>
                  <td>{p.min_gap_ms == null ? "—" : `${Math.round(p.min_gap_ms)} ms`}</td>
                  <td>{p.expected_delay_ms ? `${p.expected_delay_ms} ms` : `${cfg?.default_delay_ms ?? 0} ms`}</td>
                  <td className={p.too_fast ? "no" : "ok"}>{p.too_fast}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="muted small">
            "Quá nhanh" đếm số lần hai request vào cùng một host cách nhau ít hơn Crawl-delay mà host đó đặt trong robots.txt.
          </p>
        </div>
      </div>

      <div className="grid2">
        <div className="card">
          <h2>Đang diễn ra</h2>
          <div className="feed">
            {events.map((e, i) => (
              <div key={i} className="small">
                <span className={CLS[e.outcome] ?? ""}>{LABEL[e.outcome] ?? e.outcome}</span>{" "}
                <code>{e.url}</code> <span className="muted">· {e.status ?? "—"} · {e.ms} ms · sâu {e.depth} · {e.worker}</span>
              </div>
            ))}
          </div>
        </div>
        <div className="card">
          <h2>Trang đã tải</h2>
          <div className="controls" style={{ marginBottom: 8 }}>
            <label>Lọc kết quả
              <select value={outcome} onChange={(e) => setOutcome(e.target.value)}>
                {OUTCOMES.map((o) => <option key={o} value={o}>{o ? LABEL[o] : "tất cả"}</option>)}
              </select>
            </label>
          </div>
          <div className="feed">
            <table>
              <thead><tr><th>URL</th><th>Kết quả</th><th>Tiêu đề / trùng với</th></tr></thead>
              <tbody>
                {pages.map((p) => (
                  <tr key={p.url + p.fetched_at}>
                    <td><code>{p.url}</code></td>
                    <td className={CLS[p.outcome] ?? ""}>{LABEL[p.outcome] ?? p.outcome}</td>
                    <td className="small">{p.duplicate_of ? <>= <code>{p.duplicate_of}</code></> : p.title ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}

function Stat({ n, label }: { n: number; label: string }) {
  return <div className="card stat"><div className="num">{n}</div><div className="muted small">{label}</div></div>;
}

function Num({ label, value, onSet }: { label: string; value: number; onSet: (v: number) => void }) {
  const [v, setV] = useState(String(value));
  useEffect(() => setV(String(value)), [value]);
  return (
    <label>{label}
      <input type="number" min={0} value={v} onChange={(e) => setV(e.target.value)}
        onBlur={() => Number(v) !== value && v !== "" && onSet(Number(v))} />
    </label>
  );
}
