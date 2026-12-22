import { useCallback, useEffect, useState } from "react";
import { api, forgetTokens, lastServedBy, post, type Config, type Feed, type FeedItem, type Meta, type ReadBench, type Stats } from "./api";

const MODE_HELP: Record<Config["mode"], string> = {
  push: "Đẩy khi ghi: bài mới được chép vào feed của mọi người theo dõi. Đọc rất nhanh, nhưng người nổi tiếng đăng 1 bài là hàng chục nghìn lần ghi.",
  pull: "Kéo khi đọc: không chép gì cả. Lúc đọc mới đi lấy bài mới của từng người mình theo dõi. Ghi rẻ, đọc chậm dần khi theo dõi nhiều người.",
  hybrid: "Lai: người thường thì đẩy, người nổi tiếng (nhiều người theo dõi hơn ngưỡng) thì kéo lúc đọc. Đây là cách các mạng xã hội lớn hay dùng.",
};

function ago(ts: number) {
  const s = Math.max(0, Math.round((Date.now() - ts) / 1000));
  if (s < 60) return `${s} giây trước`;
  if (s < 3600) return `${Math.round(s / 60)} phút trước`;
  return `${Math.round(s / 3600)} giờ trước`;
}

export default function App() {
  const [meta, setMeta] = useState<Meta | null>(null);
  const [me, setMe] = useState(1);
  const [feed, setFeed] = useState<Feed | null>(null);
  const [more, setMore] = useState<FeedItem[]>([]);
  const [stats, setStats] = useState<Stats | null>(null);
  const [text, setText] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState("");
  const [bench, setBench] = useState<ReadBench | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);

  const loadMeta = useCallback(() => api<Meta>("/api/meta").then(setMeta).catch((e) => setErr(String(e.message))), []);
  const loadFeed = useCallback(async () => {
    try {
      const f = await api<Feed>("/api/feed?limit=15", {}, me);
      setFeed(f);
      setMore([]);
      setCursor(f.next_cursor);
    } catch (e) { setErr(String((e as Error).message)); }
  }, [me]);

  useEffect(() => { loadMeta(); }, [loadMeta]);
  useEffect(() => { loadFeed(); }, [loadFeed]);
  useEffect(() => {
    const tick = () => api<Stats>("/api/stats").then(setStats).catch(() => {});
    tick();
    const t = setInterval(tick, 1500);
    return () => clearInterval(t);
  }, []);

  async function run(label: string, fn: () => Promise<unknown>) {
    setErr(""); setBusy(label);
    try { await fn(); } catch (e) { setErr(String((e as Error).message)); } finally { setBusy(""); }
  }

  const publish = () => run("post", async () => {
    await post("/api/posts", { body: text }, me);
    setText("");
    setTimeout(loadFeed, 300);
  });
  const like = (id: number) => run("like", async () => { await post(`/api/posts/${id}/like`, {}, me); await loadFeed(); });
  const setConfig = (c: Partial<Config>) => run("config", async () => { await post("/api/config", c); await loadMeta(); await loadFeed(); });
  const toggleFollow = (target: number, on: boolean) => run("follow", async () => {
    await api(`/api/follow/${target}`, { method: on ? "POST" : "DELETE" }, me);
    await loadMeta(); await loadFeed();
  });
  const loadMore = () => run("more", async () => {
    if (!cursor) return;
    const f = await api<Feed>(`/api/feed?limit=15&cursor=${encodeURIComponent(cursor)}`, {}, me);
    setMore((m) => [...m, ...f.items]);
    setCursor(f.next_cursor);
  });

  if (!meta) return <div className="page">Đang tải… {err}</div>;
  const cfg = meta.config;
  const meUser = meta.users.find((u) => u.id === me)!;
  const follows = new Set(meta.edges.filter((e) => e.follower === me).map((e) => e.followee));
  const items = [...(feed?.items ?? []), ...more];
  const d = feed?.debug;

  return (
    <div className="page">
      <h1>Chương 11 · News feed</h1>
      <p className="lead">Đăng bài, đọc feed, và so sánh ba cách đưa bài vào feed: đẩy khi ghi, kéo khi đọc, và lai. Có {meta.bots.toLocaleString()} bot cùng theo dõi “{meta.users.find((u) => u.id === meta.celebrity)?.name}”; {meta.warm_bots.toLocaleString()} bot đang “hoạt động” (có feed trong cache).</p>

      <div className="card">
        <div className="controls">
          <strong>Cách phát bài:</strong>
          {(["push", "pull", "hybrid"] as const).map((m) => (
            <button key={m} className={cfg.mode === m ? "active" : ""} disabled={!!busy} onClick={() => setConfig({ mode: m })}>{m}</button>
          ))}
          <label>Ngưỡng người nổi tiếng
            <input type="number" defaultValue={cfg.celebrity_threshold} onBlur={(e) => Number(e.target.value) !== cfg.celebrity_threshold && setConfig({ celebrity_threshold: Number(e.target.value) })} />
          </label>
          <label>Người theo dõi mỗi job
            <input type="number" defaultValue={cfg.chunk_size} onBlur={(e) => Number(e.target.value) !== cfg.chunk_size && setConfig({ chunk_size: Number(e.target.value) })} />
          </label>
          <button disabled={!!busy} onClick={() => run("reset", async () => { await post("/api/reset"); forgetTokens(); await loadMeta(); await loadFeed(); })}>Làm lại từ đầu</button>
        </div>
        <p className="muted small">{MODE_HELP[cfg.mode]} Đổi cách phát sẽ xoá feed trong cache để dựng lại cho đúng.</p>
      </div>

      <div className="layout">
        <div>
          <div className="card">
            <div className="controls">
              <label>Đang xem với tư cách
                <select value={me} onChange={(e) => setMe(Number(e.target.value))}>
                  {meta.users.map((u) => <option key={u.id} value={u.id}>{u.name} (@{u.handle})</option>)}
                </select>
              </label>
              <span className="muted small">Theo dõi {meUser.following} · {meUser.followers.toLocaleString()} người theo dõi</span>
            </div>
            <div className="compose">
              <textarea value={text} maxLength={500} placeholder={`${meUser.name} ơi, bạn đang nghĩ gì?`} onChange={(e) => setText(e.target.value)} />
              <button className="primary" disabled={!text.trim() || !!busy} onClick={publish}>Đăng</button>
            </div>
            {err && <p className="no small">{err}</p>}
          </div>

          {d && (
            <div className="card debug">
              <h3>Lần đọc feed vừa rồi: {d.ms} ms</h3>
              <div className="bars">
                <Bar label="feed cache" ms={d.ms_cached_feed} total={d.ms} />
                <Bar label="kéo bài" ms={d.ms_pull} total={d.ms} />
                <Bar label="lấy nội dung" ms={d.ms_hydrate} total={d.ms} />
              </div>
              <p className="small muted">
                {d.pushed_authors} người được đẩy sẵn vào feed · {d.pulled_authors} người phải kéo lúc đọc
                {d.pulled_ids.length > 0 && ` (id ${d.pulled_ids.join(", ")}${d.pulled_authors > d.pulled_ids.length ? "…" : ""})`}
                {d.rebuilt !== null && ` · feed không có trong cache nên dựng lại từ PostgreSQL (${d.rebuilt} bài)`}
                {d.post_cache_misses > 0 && ` · ${d.post_cache_misses} bài phải đọc từ PostgreSQL`}
                {lastServedBy && ` · phục vụ bởi ${lastServedBy}`}
              </p>
            </div>
          )}

          <div className="card">
            <div className="controls"><h2>Feed của {meUser.name}</h2><button onClick={loadFeed}>Tải lại</button></div>
            {items.length === 0 && <p className="muted">Chưa có bài nào.</p>}
            {items.map((it) => (
              <div className="post" key={it.id}>
                <span className="avatar" style={{ background: it.author.color }}>{it.author.name[0]}</span>
                <div className="post-body">
                  <div><strong>{it.author.name}</strong> <span className="muted small">@{it.author.handle} · {ago(it.ts)} · #{it.id}</span></div>
                  <div>{it.body}</div>
                  <button className={`like ${it.liked ? "on" : ""}`} onClick={() => like(it.id)}>♥ {it.likes}</button>
                </div>
              </div>
            ))}
            {cursor && <button onClick={loadMore}>Xem bài cũ hơn</button>}
          </div>
        </div>

        <div>
          <div className="card">
            <h2>Theo dõi</h2>
            <table><tbody>
              {meta.users.filter((u) => u.id !== me).map((u) => (
                <tr key={u.id}>
                  <td><span className="dot" style={{ background: u.color }} />{u.name}</td>
                  <td className="muted small">{u.followers.toLocaleString()} người theo dõi{u.followers >= cfg.celebrity_threshold && cfg.celebrity_threshold > 0 ? " · nổi tiếng" : ""}</td>
                  <td><button disabled={!!busy} onClick={() => toggleFollow(u.id, !follows.has(u.id))}>{follows.has(u.id) ? "Bỏ theo dõi" : "Theo dõi"}</button></td>
                </tr>
              ))}
            </tbody></table>
          </div>

          <div className="card">
            <h2>Đo thử</h2>
            <div className="controls">
              <button disabled={!!busy} onClick={() => run("bench", () => post("/api/bench/publish", { author_id: meta.celebrity, body: "Bài đo thử từ giao diện" }))}>Người nổi tiếng đăng 1 bài</button>
              <button disabled={!!busy} onClick={() => run("bench", async () => setBench(await post<ReadBench>("/api/bench/read", { n: 200 })))}>200 bot đọc feed</button>
              <button disabled={!!busy} onClick={() => run("bench", async () => setBench(await post<ReadBench>("/api/bench/read", { n: 50, user_id: 5 })))}>Mai đọc feed 50 lần</button>
            </div>
            <div className="controls" style={{ marginTop: 8 }}>
              <button disabled={!!busy} onClick={() => run("warm", async () => { await post("/api/bots/warm", { count: meta.bots }); await loadMeta(); })}>Cho cả {meta.bots.toLocaleString()} bot hoạt động</button>
              <button disabled={!!busy} onClick={() => run("warm", async () => { await post("/api/bots/warm", { count: 5000 }); await loadMeta(); })}>5.000 bot hoạt động</button>
              <button disabled={!!busy} onClick={() => run("clear", async () => { await post("/api/feeds/clear"); await loadMeta(); })}>Xoá mọi feed trong cache</button>
            </div>
            {busy === "bench" && <p className="muted small">Đang chạy…</p>}
            {bench && <p className="small">Chế độ {bench.mode}: {bench.n} lần đọc, p50 <b>{bench.p50} ms</b>, p95 <b>{bench.p95} ms</b>, mỗi lần kéo trung bình {bench.avg_pulled_authors} người{bench.rebuilds ? `, ${bench.rebuilds} lần dựng lại feed` : ""}.</p>}
          </div>

          {stats && (
            <div className="card">
              <h2>Số liệu</h2>
              <div className="stats">
                <Stat label="Đọc feed p50" value={`${stats.read_p50} ms`} />
                <Stat label="Đọc feed p95" value={`${stats.read_p95} ms`} />
                <Stat label="Job fanout chờ" value={`${stats.queue_waiting} + ${stats.queue_in_flight}`} />
                <Stat label="Redis" value={`${stats.redis_memory} · ${stats.redis_keys.toLocaleString()} key`} />
              </div>
              <p className="small muted">
                Đã ghi vào feed {(stats.counters.fanout_writes ?? 0).toLocaleString()} lần · bỏ qua {(stats.counters.fanout_skipped_no_feed ?? 0).toLocaleString()} người không có feed trong cache · {stats.counters.feed_rebuilds ?? 0} lần dựng lại feed
              </p>
              <h3>Fanout gần đây</h3>
              <table>
                <thead><tr><th>Bài</th><th>Tác giả</th><th>Người theo dõi</th><th>Ghi vào feed</th><th>Job</th><th>Thời gian</th><th>Ghi chú</th></tr></thead>
                <tbody>
                  {stats.fanout_log.slice(0, 10).map((e) => (
                    <tr key={e.post}>
                      <td>#{e.post}</td>
                      <td>{meta.users.find((u) => u.id === e.author)?.name ?? e.author}</td>
                      <td>{e.followers.toLocaleString()}</td>
                      <td>{e.writes.toLocaleString()}</td>
                      <td>{e.chunks}</td>
                      <td>{e.ms} ms</td>
                      <td className="muted small">{e.skipped === "pull mode" ? "chế độ kéo, không chép" : e.skipped ? "người nổi tiếng: để người đọc tự kéo" : e.mode}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function Bar({ label, ms, total }: { label: string; ms: number; total: number }) {
  return (
    <div className="bar-row">
      <span>{label}</span>
      <div className="bar"><div style={{ width: `${total ? Math.min(100, (ms / total) * 100) : 0}%` }} /></div>
      <span className="small">{ms} ms</span>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return <div className="stat"><div className="muted small">{label}</div><div className="num">{value}</div></div>;
}
