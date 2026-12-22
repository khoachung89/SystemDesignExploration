"use client";

import { useCallback, useEffect, useState } from "react";
import { api, type CollisionResult, type HitResult, type Link, type LinkStats, type ServiceStats } from "@/lib/api";

const TTL_OPTIONS = [
  { label: "Không hết hạn", s: 0 },
  { label: "1 phút", s: 60 },
  { label: "1 giờ", s: 3600 },
  { label: "1 ngày", s: 86400 },
];

const STRATEGY_HELP: Record<string, string> = {
  counter: "Số tăng dần từ sequence (mỗi replica giữ sẵn 100 số), xáo trộn rồi đổi sang base62. Không bao giờ trùng.",
  hash: "Lấy vài ký tự đầu của SHA-256(URL). Cùng URL ra cùng mã; trùng với URL khác thì thêm muối và băm lại.",
};

export default function Home() {
  const [links, setLinks] = useState<Link[]>([]);
  const [stats, setStats] = useState<ServiceStats | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [detail, setDetail] = useState<LinkStats | null>(null);

  const refresh = useCallback(async () => {
    const [l, s] = await Promise.all([api<Link[]>("links?limit=15"), api<ServiceStats>("stats")]).catch(() => [null, null]);
    if (l) setLinks(l);
    if (s) setStats(s);
  }, []);

  useEffect(() => {
    refresh();
    const t = setInterval(refresh, 3000);
    return () => clearInterval(t);
  }, [refresh]);

  useEffect(() => {
    if (!selected) return setDetail(null);
    let alive = true;
    const load = () => api<LinkStats>(`links/${selected}/stats`).then((d) => alive && setDetail(d)).catch(() => alive && setDetail(null));
    load();
    const t = setInterval(load, 3000);
    return () => { alive = false; clearInterval(t); };
  }, [selected]);

  return (
    <>
      <div className="grid2">
        <CreateForm onCreated={(l) => { setSelected(l.code); refresh(); }} />
        <ServicePanel stats={stats} onReset={async () => { await api("reset", { method: "POST" }); setSelected(null); refresh(); }} />
      </div>
      <div className="grid2">
        <LinkList links={links} selected={selected} onSelect={setSelected} onDeleted={() => { setSelected(null); refresh(); }} />
        <Detail detail={detail} />
      </div>
      <div className="grid2">
        <HitLab code={selected} onDone={refresh} />
        <CollisionLab onDone={refresh} />
      </div>
    </>
  );
}

function CreateForm({ onCreated }: { onCreated: (l: Link) => void }) {
  const [url, setUrl] = useState("https://example.com/san-pham/ao-khoac-mua-dong?ref=newsletter&utm_campaign=thang12");
  const [alias, setAlias] = useState("");
  const [strategy, setStrategy] = useState<"counter" | "hash">("counter");
  const [redirect, setRedirect] = useState<301 | 302>(302);
  const [ttl, setTtl] = useState(0);
  const [result, setResult] = useState<Link | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit() {
    setBusy(true); setError(null); setResult(null);
    try {
      const l = await api<Link>("links", {
        method: "POST",
        body: JSON.stringify({ url, alias: alias || undefined, strategy, redirect, expires_in_s: ttl }),
      });
      setResult(l);
      onCreated(l);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card">
      <h2>Tạo link ngắn</h2>
      <label>URL gốc</label>
      <input value={url} onChange={(e) => setUrl(e.target.value)} />
      <div className="row">
        <div>
          <label>Cách sinh mã</label>
          <select value={strategy} onChange={(e) => setStrategy(e.target.value as "counter" | "hash")} disabled={!!alias}>
            <option value="counter">counter + base62</option>
            <option value="hash">băm SHA-256</option>
          </select>
        </div>
        <div>
          <label>Kiểu chuyển hướng</label>
          <select value={redirect} onChange={(e) => setRedirect(Number(e.target.value) as 301 | 302)}>
            <option value={302}>302 tạm thời</option>
            <option value={301}>301 vĩnh viễn</option>
          </select>
        </div>
        <div>
          <label>Hết hạn</label>
          <select value={ttl} onChange={(e) => setTtl(Number(e.target.value))}>
            {TTL_OPTIONS.map((o) => <option key={o.s} value={o.s}>{o.label}</option>)}
          </select>
        </div>
      </div>
      <label>Alias tự chọn (không bắt buộc)</label>
      <input value={alias} placeholder="vd: khuyen-mai-tet" onChange={(e) => setAlias(e.target.value.trim())} />
      <p className="muted" style={{ fontSize: 13 }}>
        {alias ? "Có alias thì dùng đúng alias đó làm mã; trùng thì báo lỗi 409." : STRATEGY_HELP[strategy]}
        {" "}
        {redirect === 301
          ? "301: trình duyệt và edge được giữ lại, nên lần bấm sau có thể không tới server (không đếm được)."
          : "302: không ai được cache, mọi lượt bấm đều tới server và được đếm."}
      </p>
      <div className="actions">
        <button className="primary" onClick={submit} disabled={busy}>Rút gọn</button>
      </div>
      {error && <div className="result error">{error}</div>}
      {result && (
        <div className="result">
          <div><a href={result.short_url} target="_blank" rel="noreferrer" className="mono">{result.short_url}</a></div>
          <div className="muted" style={{ fontSize: 13, marginTop: 4 }}>
            {result.reused
              ? "URL này đã được rút gọn trước đó với cùng lựa chọn, nên trả lại mã cũ."
              : `Mã mới, ${result.attempts === 1 ? "lần thử đầu đã trống" : `phải thử ${result.attempts} lần vì trùng`}.`}
          </div>
        </div>
      )}
    </section>
  );
}

function ServicePanel({ stats, onReset }: { stats: ServiceStats | null; onReset: () => void }) {
  if (!stats) return <section className="card"><h2>Dịch vụ</h2><p className="muted">Đang tải…</p></section>;
  const c = stats.counters;
  const lookups = (c.cache_hit ?? 0) + (c.cache_miss ?? 0) + (c.cache_negative ?? 0);
  const hitRatio = lookups ? Math.round((100 * ((c.cache_hit ?? 0) + (c.cache_negative ?? 0))) / lookups) : 0;
  const items: [string, string | number][] = [
    ["Link trong DB", stats.links],
    ["Lượt chuyển hướng tới API", c.redirects ?? 0],
    ["Lượt bấm đã đếm vào DB", stats.counted_clicks],
    ["Sự kiện còn trong stream", stats.stream_length ?? "?"],
    ["Cache trúng (Redis)", `${hitRatio}%`],
    ["Lần đọc DB khi chuyển hướng", c.db_lookups ?? 0],
    ["Mã không tồn tại (nhớ tạm)", c.cache_negative ?? 0],
    ["Tạo bằng counter / băm / alias", `${c.created_counter ?? 0} / ${c.created_hash ?? 0} / ${c.created_alias ?? 0}`],
    ["Trả lại mã cũ (trùng URL)", c.reused ?? 0],
    ["Va chạm băm đã xử lý", c.hash_collisions ?? 0],
    ["Bị chặn vì tạo quá nhanh", c.rate_limited ?? 0],
  ];
  return (
    <section className="card">
      <h2>Dịch vụ <span className="muted" style={{ fontSize: 13, fontWeight: 400 }}>· số liệu chung của mọi replica</span></h2>
      <div className="stats">
        {items.map(([k, v]) => <div className="stat" key={k}><div className="k">{k}</div><div className="v">{v}</div></div>)}
      </div>
      <p className="muted" style={{ fontSize: 13 }}>
        Cache link {stats.settings.cache_ttl_s}s · nhớ mã không tồn tại {stats.settings.negative_ttl_s}s ·
        edge giữ 301 tối đa {stats.settings.edge_max_age_s}s · tối đa {stats.settings.create_limit_per_min} link/phút mỗi IP
      </p>
      <div className="actions"><button className="danger" onClick={onReset}>Xoá sạch dữ liệu thử</button></div>
    </section>
  );
}

function LinkList({ links, selected, onSelect, onDeleted }: { links: Link[]; selected: string | null; onSelect: (c: string) => void; onDeleted: () => void }) {
  return (
    <section className="card">
      <h2>Link gần đây</h2>
      {links.length === 0 ? <p className="muted">Chưa có link nào.</p> : (
        <table>
          <thead><tr><th>Mã</th><th>Kiểu</th><th>Lượt bấm</th><th></th></tr></thead>
          <tbody>
            {links.map((l) => (
              <tr key={l.code} style={l.code === selected ? { background: "#f0f4fc" } : undefined}>
                <td>
                  <button className="link mono" onClick={() => onSelect(l.code)}>{l.code}</button>
                  <div className="muted url" title={l.url}>{l.url}</div>
                </td>
                <td>
                  <span className="tag">{l.strategy}</span>
                  <span className={`tag r${l.redirect}`}>{l.redirect}</span>
                  {l.expires_at && <span className="tag">hết hạn {new Date(l.expires_at).toLocaleTimeString()}</span>}
                </td>
                <td>{l.clicks}</td>
                <td>
                  <button className="link" onClick={async () => { await api(`links/${l.code}`, { method: "DELETE" }); onDeleted(); }}>xoá</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

function Detail({ detail }: { detail: LinkStats | null }) {
  if (!detail) return <section className="card"><h2>Thống kê link</h2><p className="muted">Chọn một mã ở bảng bên trái.</p></section>;
  // Last 30 minutes, one bar per minute, empty minutes included.
  const now = Math.floor(Date.now() / 60000);
  const byMinute = new Map(detail.per_minute.map((p) => [Math.floor(new Date(p.minute).getTime() / 60000), p.n]));
  const bars = Array.from({ length: 30 }, (_, i) => byMinute.get(now - 29 + i) ?? 0);
  const max = Math.max(1, ...bars);
  return (
    <section className="card">
      <h2>Thống kê <span className="mono">{detail.code}</span></h2>
      <div className="kv">
        <span className="muted">Link ngắn</span><a className="mono" href={detail.short_url} target="_blank" rel="noreferrer">{detail.short_url}</a>
        <span className="muted">Trỏ tới</span><span className="url" title={detail.url}>{detail.url}</span>
        <span className="muted">Tạo lúc</span><span>{new Date(detail.created_at).toLocaleString()}</span>
        <span className="muted">Tổng lượt bấm</span><strong>{detail.clicks}</strong>
      </div>
      <h3>Lượt bấm 30 phút qua</h3>
      <div className="bars">{bars.map((n, i) => <div key={i} style={{ height: `${(100 * n) / max}%` }} title={`${n}`} />)}</div>
      <h3>Nguồn</h3>
      {detail.referrers.length === 0 ? <p className="muted">Chưa có.</p> : (
        <table><tbody>{detail.referrers.map((r) => <tr key={r.referrer}><td>{r.referrer}</td><td>{r.n}</td></tr>)}</tbody></table>
      )}
      <p className="muted" style={{ fontSize: 13 }}>
        Số liệu do worker cộng dồn từ stream, nên trễ vài giây so với lượt bấm thật.
      </p>
    </section>
  );
}

function Tally({ title, m }: { title: string; m: Record<string, number> }) {
  return (
    <div style={{ marginBottom: 6 }}>
      <span className="muted" style={{ fontSize: 13 }}>{title}: </span>
      {Object.entries(m).map(([k, v]) => <span key={k} className="tag">{k} × {v}</span>)}
    </div>
  );
}

function HitLab({ code, onDone }: { code: string | null; onDone: () => void }) {
  const [n, setN] = useState(50);
  const [res, setRes] = useState<HitResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function run() {
    if (!code) return;
    setBusy(true); setError(null);
    try {
      setRes(await api<HitResult>("lab/hit", { method: "POST", body: JSON.stringify({ code, n }) }));
      onDone();
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  return (
    <section className="card">
      <h2>Thử bấm hàng loạt</h2>
      <p className="muted" style={{ fontSize: 13 }}>
        Gửi {n} request thật tới link ngắn qua edge (nginx có cache), như trình duyệt bấm vào.
        Thử với một link 302 rồi một link 301 và so sánh cột edge cache và số lượt được đếm.
      </p>
      <div className="row">
        <div><label>Mã</label><input value={code ?? ""} readOnly placeholder="chọn một link" /></div>
        <div><label>Số request</label><input type="number" min={1} max={500} value={n} onChange={(e) => setN(Number(e.target.value))} /></div>
        <div style={{ flex: 0 }}><button className="primary" onClick={run} disabled={!code || busy}>Gửi</button></div>
      </div>
      {error && <div className="result error">{error}</div>}
      {res && (
        <div className="result">
          <Tally title="Mã trả về" m={res.status} />
          <Tally title="Edge cache (nginx)" m={res.edge_cache} />
          <Tally title="Cache ứng dụng (Redis)" m={res.app_cache} />
          <Tally title="Replica trả lời" m={res.served_by} />
          <div className="muted" style={{ fontSize: 13 }}>Thời gian: p50 {res.ms.p50} ms · p95 {res.ms.p95} ms · lâu nhất {res.ms.max} ms</div>
        </div>
      )}
    </section>
  );
}

function CollisionLab({ onDone }: { onDone: () => void }) {
  const [len, setLen] = useState(2);
  const [n, setN] = useState(300);
  const [res, setRes] = useState<CollisionResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function run() {
    setBusy(true); setError(null);
    try {
      setRes(await api<CollisionResult>("lab/collisions", { method: "POST", body: JSON.stringify({ n, hash_length: len }) }));
      onDone();
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  const max = res ? Math.max(1, ...Object.values(res.attempts_histogram)) : 1;
  return (
    <section className="card">
      <h2>Va chạm khi băm</h2>
      <p className="muted" style={{ fontSize: 13 }}>
        Tạo nhiều URL ngẫu nhiên bằng cách băm, với mã rất ngắn để va chạm xảy ra sớm.
        Mã 2 ký tự chỉ có 62² = 3.844 giá trị; càng đầy càng phải thử lại nhiều.
      </p>
      <div className="row">
        <div><label>Độ dài mã</label>
          <select value={len} onChange={(e) => setLen(Number(e.target.value))}>
            {[2, 3, 4, 7].map((x) => <option key={x} value={x}>{x} ký tự ({(62 ** x).toLocaleString()} mã)</option>)}
          </select>
        </div>
        <div><label>Số URL</label><input type="number" min={1} max={2000} value={n} onChange={(e) => setN(Number(e.target.value))} /></div>
        <div style={{ flex: 0 }}><button className="primary" onClick={run} disabled={busy}>Chạy</button></div>
      </div>
      {error && <div className="result error">{error}</div>}
      {res && (
        <div className="result">
          <div style={{ marginBottom: 8 }}>
            Đã dùng {res.used.toLocaleString()} / {res.space.toLocaleString()} mã
            ({((100 * res.used) / res.space).toFixed(1)}%) · {res.ms} ms{res.failed ? ` · ${res.failed} lỗi` : ""}
          </div>
          {Object.entries(res.attempts_histogram).sort((a, b) => Number(a[0]) - Number(b[0])).map(([k, v]) => (
            <div className="hist" key={k}>
              <span>{k} lần thử</span>
              <div className="b" style={{ width: `${(100 * v) / max}%` }} />
              <span>{v}</span>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
