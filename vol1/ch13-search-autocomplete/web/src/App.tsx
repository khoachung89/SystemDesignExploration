import { useEffect, useRef, useState } from "react";
import { GatewayStats, Item, Pipeline, SuggestResult, api, suggest } from "./api";

const DEBOUNCE_MS = 120;

// Vietnamese marks removed, same rule as the server, so we can bold the typed part.
const PLAIN: Record<string, string> = {};
for (const [base, marked] of Object.entries({ a: "àáảãạăằắẳẵặâầấẩẫậ", e: "èéẻẽẹêềếểễệ", i: "ìíỉĩị", o: "òóỏõọôồốổỗộơờớởỡợ", u: "ùúủũụưừứửữự", y: "ỳýỷỹỵ", d: "đ" }))
  for (const ch of marked) PLAIN[ch] = base;
const fold = (s: string) => [...s.toLowerCase()].map((c) => PLAIN[c] ?? c).join("").replace(/\s+/g, " ").trimStart();

export default function App() {
  const [refresh, setRefresh] = useState(0);
  const bump = () => setRefresh((n) => n + 1);
  return (
    <div className="page">
      <h1>Chương 13 · Gợi ý tìm kiếm (autocomplete)</h1>
      <p className="lead">
        Gõ vào ô tìm kiếm: mỗi lần gõ gọi <code>/api/suggest</code>, gateway Go chọn shard theo chữ cái đầu, shard trả về top 10 đã tính sẵn
        trong cây trie. Bấm Tìm để ghi lại truy vấn; bộ gom (aggregator) đếm theo giờ và vài giây sau dựng snapshot mới.
      </p>
      <div className="grid">
        <div>
          <SearchBox onSearched={bump} />
          <Trend onDone={bump} />
          <Blocklist refresh={refresh} onDone={bump} />
        </div>
        <div>
          <PipelinePanel refresh={refresh} onDone={bump} />
          <GatewayPanel />
          <Trending refresh={refresh} />
        </div>
      </div>
    </div>
  );
}

function SearchBox({ onSearched }: { onSearched: () => void }) {
  const [q, setQ] = useState("");
  const [res, setRes] = useState<SuggestResult | null>(null);
  const [sel, setSel] = useState(-1);
  const [calls, setCalls] = useState({ sent: 0, skipped: 0 });
  const [msg, setMsg] = useState("");
  const ctrl = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!q.trim()) {
      setRes(null);
      return;
    }
    // wait until typing pauses; every keystroke that lands inside the pause is one request saved
    const t = window.setTimeout(async () => {
      ctrl.current?.abort(); // an older, slower answer must not overwrite a newer one
      const c = new AbortController();
      ctrl.current = c;
      setCalls((x) => ({ ...x, sent: x.sent + 1 }));
      try {
        setRes(await suggest(q, c.signal));
        setSel(-1);
      } catch (e) {
        if ((e as Error).name !== "AbortError") setMsg(String(e));
      }
    }, DEBOUNCE_MS);
    return () => {
      window.clearTimeout(t);
      setCalls((x) => ({ ...x, skipped: x.skipped + 1 }));
    };
  }, [q]);

  async function run(text: string) {
    if (!text.trim()) return;
    const r = await api.search(text);
    setMsg(`Đã ghi lại “${r.q}”. Nó sẽ được đếm trong vài giây và vào gợi ý ở lần dựng snapshot sau (nếu đủ số lần tìm).`);
    setQ(text);
    setRes(null);
    onSearched();
  }

  function onKey(e: React.KeyboardEvent) {
    const n = res?.items.length ?? 0;
    if (e.key === "ArrowDown" && n) { setSel((s) => (s + 1) % n); e.preventDefault(); }
    else if (e.key === "ArrowUp" && n) { setSel((s) => (s <= 0 ? n - 1 : s - 1)); e.preventDefault(); }
    else if (e.key === "Enter") run(sel >= 0 && res ? res.items[sel].text : q);
    else if (e.key === "Escape") setRes(null);
  }

  const typed = fold(q);
  return (
    <div className="card">
      <h2>Tìm kiếm</h2>
      <div className="search">
        <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={onKey} placeholder="thử: ha noi, go, kub, pho, lich…" />
        <button onClick={() => run(q)}>Tìm</button>
        {res && res.items.length > 0 && (
          <ul className="drop">
            {res.items.map((it, i) => (
              <li key={it.text} className={i === sel ? "sel" : ""} onMouseDown={() => run(it.text)} onMouseEnter={() => setSel(i)}>
                <Highlight text={it.text} typed={typed} />
                <span className="score">{Math.round(it.score)}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
      {res && (
        <div className="small muted meta">
          {res.items.length} gợi ý · {res.ms.toFixed(1)} ms trình duyệt
          {res.took_us !== undefined && <> · {res.took_us} µs trong shard</>}
          {res.shard !== undefined && <> · shard {res.shard}</>}
          {res.steps !== undefined && <> · {res.steps} bước trên cây</>}
          {res.cache && <> · cache gateway: <b className={res.cache === "HIT" ? "ok" : ""}>{res.cache}</b></>}
          {res.version !== undefined && <> · snapshot v{res.version}</>}
        </div>
      )}
      <div className="small muted">Đã gửi {calls.sent} yêu cầu; {Math.max(0, calls.skipped - calls.sent)} lần gõ không cần gọi nhờ chờ {DEBOUNCE_MS} ms.</div>
      {msg && <div className="small note">{msg}</div>}
    </div>
  );
}

// Bold the part of the suggestion the user already typed (matching without marks).
function Highlight({ text, typed }: { text: string; typed: string }) {
  const n = typed.length;
  if (n && fold(text).startsWith(typed)) return <span><b>{text.slice(0, n)}</b>{text.slice(n)}</span>;
  return <span>{text}</span>;
}

function Trend({ onDone }: { onDone: () => void }) {
  const [q, setQ] = useState("lịch nghỉ tết 2027 chính thức");
  const [times, setTimes] = useState(2000);
  const [msg, setMsg] = useState("");
  return (
    <div className="card">
      <h2>Giả lập một xu hướng</h2>
      <p className="small muted">Ghi một loạt lượt tìm cho cùng một truy vấn, như khi có tin nóng. Sau một hai lần dựng snapshot, gõ vài chữ đầu để thấy nó leo lên.</p>
      <div className="controls">
        <input value={q} onChange={(e) => setQ(e.target.value)} style={{ flex: 1 }} />
        <label>số lượt <input type="number" value={times} min={1} max={5000} onChange={(e) => setTimes(Number(e.target.value))} /></label>
        <button onClick={async () => { const r = await api.search(q, times); setMsg(`Đã ghi ${r.logged} lượt “${r.q}”.`); onDone(); }}>Ghi</button>
      </div>
      {msg && <div className="small note">{msg}</div>}
    </div>
  );
}

function Blocklist({ refresh, onDone }: { refresh: number; onDone: () => void }) {
  const [list, setList] = useState<string[]>([]);
  const [term, setTerm] = useState("");
  useEffect(() => { api.blocklist().then(setList).catch(() => {}); }, [refresh]);
  return (
    <div className="card">
      <h2>Lọc từ không muốn gợi ý</h2>
      <p className="small muted">Truy vấn có chứa từ bị chặn không bao giờ vào snapshot. Thêm từ thì snapshot được dựng lại ngay, không chờ lịch.</p>
      <div className="controls">
        <input value={term} onChange={(e) => setTerm(e.target.value)} placeholder="ví dụ: homestay" />
        <button onClick={async () => { if (term.trim()) { await api.block(term, true); setTerm(""); onDone(); } }}>Chặn</button>
      </div>
      <div className="chips">
        {list.map((t) => (
          <span key={t} className="chip">{t} <button className="x" onClick={async () => { await api.block(t, false); onDone(); }}>×</button></span>
        ))}
        {list.length === 0 && <span className="small muted">chưa chặn từ nào</span>}
      </div>
    </div>
  );
}

function PipelinePanel({ refresh, onDone }: { refresh: number; onDone: () => void }) {
  const [p, setP] = useState<Pipeline | null>(null);
  useEffect(() => {
    const load = () => api.pipeline().then(setP).catch(() => setP(null));
    load();
    const id = window.setInterval(load, 2000);
    return () => window.clearInterval(id);
  }, [refresh]);
  if (!p) return <div className="card muted">Đang chờ collector…</div>;
  const age = p.snapshot ? Math.round((Date.now() - p.snapshot.built_at) / 1000) : null;
  return (
    <div className="card">
      <div className="row between">
        <h2>Đường thu thập dữ liệu</h2>
        <div className="row">
          <button onClick={async () => { await api.rebuild(); onDone(); }}>Dựng snapshot ngay</button>
          <button onClick={async () => { await api.reset(); onDone(); }}>Gieo lại dữ liệu</button>
        </div>
      </div>
      <div className="flow small">
        <span>lượt tìm → stream Redis<br /><b>{p.waiting_in_stream}</b> đang chờ</span>
        <span>→ aggregator đếm theo giờ<br /><b>{Number(p.total_searches).toLocaleString("vi-VN")}</b> lượt, <b>{Number(p.distinct_queries).toLocaleString("vi-VN")}</b> truy vấn</span>
        <span>→ snapshot mỗi {p.build_every_s}s<br />{p.snapshot ? <><b>v{p.snapshot.version}</b>, {p.snapshot.total} truy vấn, {p.snapshot.took_ms} ms, {age}s trước</> : "chưa có"}</span>
        <span>→ {p.shards} shard tải về, dựng trie</span>
      </div>
      <div className="small muted">
        Điểm = Σ số lượt × 0.5^(tuổi tính bằng giờ / {p.half_life_h}); truy vấn ít hơn {p.min_count} lượt bị bỏ.
        {p.snapshot && <> Chia shard theo chữ đầu: {p.snapshot.starts.map((s, i) => `shard ${i} từ “${s || "đầu"}”`).join(", ")}.</>}
      </div>
    </div>
  );
}

function GatewayPanel() {
  const [g, setG] = useState<GatewayStats | null>(null);
  useEffect(() => {
    const load = () => api.gateway().then(setG).catch(() => setG(null));
    load();
    const id = window.setInterval(load, 2000);
    return () => window.clearInterval(id);
  }, []);
  if (!g) return <div className="card muted">Đang chờ gateway…</div>;
  const total = g.cache_hits + g.cache_misses;
  return (
    <div className="card">
      <div className="row between">
        <h2>Gateway và các shard</h2>
        <button onClick={() => api.clearCache()}>Xoá cache</button>
      </div>
      <div className="small">
        Cache gateway (TTL {g.cache_ttl_s}s): {g.cache_hits} trúng / {total} ({total ? Math.round((100 * g.cache_hits) / total) : 0}%), {g.cache_entries} mục
      </div>
      <table className="small">
        <thead><tr><th>shard</th><th>snapshot</th><th>truy vấn</th><th>nút trie</th><th>dựng</th><th>được chuyển tới</th></tr></thead>
        <tbody>
          {g.shards.map((s) => (
            <tr key={s.shard}>
              <td>{s.shard}</td>
              {s.error ? <td colSpan={5} className="bad">{s.error}</td> : (
                <><td>v{s.version}</td><td>{s.queries}</td><td>{s.nodes}</td><td>{s.last_build_ms} ms</td><td>{s.routed}</td></>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Trending({ refresh }: { refresh: number }) {
  const [items, setItems] = useState<Item[]>([]);
  useEffect(() => {
    const load = () => api.trending().then(setItems).catch(() => {});
    load();
    const id = window.setInterval(load, 5000);
    return () => window.clearInterval(id);
  }, [refresh]);
  return (
    <div className="card">
      <h2>Phổ biến nhất trong snapshot hiện tại</h2>
      <ol className="small trending">
        {items.map((i) => <li key={i.text}>{i.text} <span className="muted">{Math.round(i.score)}</span></li>)}
      </ol>
    </div>
  );
}
