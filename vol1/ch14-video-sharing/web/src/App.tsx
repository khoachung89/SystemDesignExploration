import { useEffect, useRef, useState } from "react";
import Hls from "hls.js";
import { api, fmtBytes, fmtKbps, fmtTime, type Task, type Video } from "./api";
import { forget, savedFor, sendParts, startUpload, type Progress } from "./upload";

// Tiny hash router: #/, #/v/12, #/upload, #/pipeline
function useRoute() {
  const [hash, setHash] = useState(location.hash || "#/");
  useEffect(() => {
    const on = () => setHash(location.hash || "#/");
    addEventListener("hashchange", on);
    return () => removeEventListener("hashchange", on);
  }, []);
  return hash;
}

function usePoll<T>(fn: () => Promise<T>, ms: number, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    const tick = () => fn().then((d) => { if (live) { setData(d); setErr(null); } }).catch((e) => live && setErr(String(e.message || e)));
    tick();
    const t = setInterval(tick, ms);
    return () => { live = false; clearInterval(t); };
  }, deps); // eslint-disable-line react-hooks/exhaustive-deps
  return { data, err };
}

export default function App() {
  const route = useRoute();
  const m = route.match(/^#\/v\/(\d+)/);
  return (
    <div className="page">
      <header className="top">
        <a href="#/" className="brand"><span className="reel">▮▮</span> Thước Phim</a>
        <nav>
          <a href="#/" className={route === "#/" ? "on" : ""}>Trang chủ</a>
          <a href="#/upload" className={route === "#/upload" ? "on" : ""}>Đăng video</a>
          <a href="#/pipeline" className={route === "#/pipeline" ? "on" : ""}>Dây chuyền xử lý</a>
        </nav>
        <span className="muted small">Chương 14 · chia sẻ video</span>
      </header>
      {m ? <Watch id={Number(m[1])} /> : route === "#/upload" ? <Upload /> : route === "#/pipeline" ? <Pipeline /> : <Home />}
    </div>
  );
}

function Home() {
  const { data, err } = usePoll(() => api.list(), 5000);
  if (err) return <p className="error">Lỗi: {err}</p>;
  if (!data) return <p className="muted">Đang tải…</p>;
  if (!data.items.length)
    return <p className="muted">Chưa có video nào xong. Worker đang dựng hai clip mẫu, hoặc <a href="#/upload">đăng một video</a>.</p>;
  return (
    <div className="grid">
      {data.items.map((v) => (
        <a key={v.id} className="card" href={`#/v/${v.id}`}>
          <div className="thumb">
            {v.urls && <img src={v.urls.thumb} alt="" loading="lazy" />}
            <span className="dur">{fmtTime(v.duration_s)}</span>
          </div>
          <div className="title">{v.title}</div>
          <div className="muted small">{v.channel} · {(v.views + v.views_pending).toLocaleString("vi")} lượt xem</div>
        </a>
      ))}
    </div>
  );
}

type Stats = { level: number; auto: boolean; bw: number; buffer: number; dropped: number; frags: number };

function Watch({ id }: { id: number }) {
  const { data, err } = usePoll(() => api.get(id), 3000, [id]);
  const videoRef = useRef<HTMLVideoElement>(null);
  const hlsRef = useRef<Hls | null>(null);
  const [levels, setLevels] = useState<{ height: number; bitrate: number }[]>([]);
  const [stats, setStats] = useState<Stats | null>(null);
  const [counted, setCounted] = useState(false);
  const [cap, setCap] = useState<number>(-1);
  const v = data?.video;
  const ready = v?.status === "ready" && v.urls;

  useEffect(() => {
    const el = videoRef.current;
    if (!ready || !el || !v?.urls) return;
    setCounted(false);
    if (Hls.isSupported()) {
      const hls = new Hls({ capLevelToPlayerSize: false, startLevel: -1 });
      hlsRef.current = hls;
      hls.loadSource(v.urls.master);
      hls.attachMedia(el);
      hls.on(Hls.Events.MANIFEST_PARSED, (_e, d) => setLevels(d.levels.map((l) => ({ height: l.height, bitrate: l.bitrate }))));
      let frags = 0;
      hls.on(Hls.Events.FRAG_LOADED, () => { frags++; });
      const t = setInterval(() => {
        const q = el.getVideoPlaybackQuality?.();
        let buffer = 0;
        for (let i = 0; i < el.buffered.length; i++)
          if (el.buffered.start(i) <= el.currentTime && el.currentTime <= el.buffered.end(i)) buffer = el.buffered.end(i) - el.currentTime;
        setStats({ level: hls.currentLevel, auto: hls.autoLevelEnabled, bw: hls.bandwidthEstimate, buffer, dropped: q?.droppedVideoFrames ?? 0, frags });
      }, 500);
      return () => { clearInterval(t); hls.destroy(); hlsRef.current = null; };
    }
    el.src = v.urls.master; // Safari plays HLS natively
  }, [ready, v?.urls?.master]); // eslint-disable-line react-hooks/exhaustive-deps

  // Count a view once the viewer has watched 5 seconds, not on page load.
  const onTime = () => {
    const el = videoRef.current;
    if (!counted && el && el.currentTime >= 5) { setCounted(true); api.view(id).catch(() => {}); }
  };
  const pick = (i: number) => {
    setCap(i);
    if (hlsRef.current) hlsRef.current.currentLevel = i; // -1 = auto
  };

  if (err) return <p className="error">Lỗi: {err}</p>;
  if (!data || !v) return <p className="muted">Đang tải…</p>;
  const ladder = Array.isArray(v.renditions) ? [] : v.renditions.ladder || [];
  const sb = Array.isArray(v.renditions) ? null : v.renditions.storyboard;
  return (
    <div className="watch">
      <div className="main">
        {ready ? (
          <video ref={videoRef} controls playsInline className="player" poster={v.urls!.thumb} onTimeUpdate={onTime} />
        ) : (
          <div className="player placeholder">
            {v.status === "failed" ? <span className="error">Xử lý lỗi: {v.error}</span> : <span>Đang xử lý… ({v.status})</span>}
          </div>
        )}
        {ready && sb && (
          <div className="storyboard" title="Bấm vào một khung để tua tới đó">
            {Array.from({ length: sb.tiles }, (_, i) => (
              <button key={i} onClick={() => { if (videoRef.current) videoRef.current.currentTime = i * sb.step_s; }}
                style={{ backgroundImage: `url(${v.urls!.storyboard})`, backgroundPosition: `${(i / (sb.tiles - 1)) * 100}% 0`, backgroundSize: `${sb.tiles * 100}% 100%` }}>
                <span>{fmtTime(i * sb.step_s)}</span>
              </button>
            ))}
          </div>
        )}
        <h1>{v.title}</h1>
        <div className="muted">{v.channel} · {(v.views + v.views_pending).toLocaleString("vi")} lượt xem
          {v.views_pending > 0 && <span className="small"> ({v.views_pending} lượt còn trong Redis, chưa ghi vào PostgreSQL)</span>}
        </div>
        {v.description && <p>{v.description}</p>}
      </div>
      <aside className="side">
        {ready && (
          <section className="panel">
            <h3>Chất lượng</h3>
            <div className="chips">
              <button className={cap === -1 ? "on" : ""} onClick={() => pick(-1)}>Tự động</button>
              {levels.map((l, i) => (
                <button key={i} className={cap === i ? "on" : ""} onClick={() => pick(i)}>{l.height}p</button>
              ))}
            </div>
            {stats && (
              <table className="kv">
                <tbody>
                  <tr><td>Đang phát</td><td>{levels[stats.level]?.height ?? "–"}p {stats.auto ? "(tự chọn)" : "(cố định)"}</td></tr>
                  <tr><td>Ước lượng băng thông</td><td>{fmtKbps(stats.bw)}</td></tr>
                  <tr><td>Bộ đệm phía trước</td><td>{stats.buffer.toFixed(1)} s</td></tr>
                  <tr><td>Đoạn đã tải</td><td>{stats.frags}</td></tr>
                  <tr><td>Khung hình rớt</td><td>{stats.dropped}</td></tr>
                </tbody>
              </table>
            )}
          </section>
        )}
        <section className="panel">
          <h3>Các bản đã mã hoá</h3>
          <table className="tbl">
            <thead><tr><th>Bản</th><th>Đoạn</th><th>Dung lượng</th><th>Bitrate TB</th><th>Mã hoá</th></tr></thead>
            <tbody>
              {ladder.map((r) => (
                <tr key={r.height}><td>{r.width}×{r.height}</td><td>{r.segments}</td><td>{fmtBytes(r.bytes)}</td>
                  <td>{fmtKbps(r.avg_bps)}</td><td>{r.encode_s}s ({r.speed}×)</td></tr>
              ))}
            </tbody>
          </table>
          <p className="small muted">Gốc: {v.width}×{v.height}, {fmtTime(v.duration_s)}, {fmtBytes(v.size_bytes)}{v.has_audio === false ? ", không có tiếng" : ""}.</p>
        </section>
        <Graph tasks={data.tasks} />
        {v.status === "failed" && <button onClick={() => api.retry(id)}>Thử lại các bước lỗi</button>}
        <button className="danger" onClick={async () => { if (confirm("Xoá video này?")) { await api.remove(id); location.hash = "#/"; } }}>Xoá video</button>
      </aside>
    </div>
  );
}

const STEP_LABEL: Record<string, string> = {
  inspect: "Đọc thông tin file", thumbnail: "Ảnh đại diện", storyboard: "Dải khung xem trước",
  r240: "Mã hoá 240p", r360: "Mã hoá 360p", r720: "Mã hoá 720p", package: "Ghép danh sách phát", publish: "Công bố",
};

function Graph({ tasks }: { tasks: Task[] }) {
  if (!tasks.length) return <section className="panel"><h3>Các bước xử lý</h3><p className="muted small">Chưa bắt đầu (đang chờ upload xong).</p></section>;
  const cols: string[][] = [["inspect"], ["thumbnail", "storyboard", "r240", "r360", "r720"], ["package"], ["publish"]];
  const by = Object.fromEntries(tasks.map((t) => [t.name, t]));
  return (
    <section className="panel">
      <h3>Các bước xử lý</h3>
      <div className="dag">
        {cols.map((col, i) => (
          <div key={i} className="col">
            {col.filter((n) => by[n]).map((n) => {
              const t = by[n];
              const took = t.output?.took_s as number | undefined;
              return (
                <div key={n} className={`step s-${t.status}`} title={t.error || (t.output?.reason as string) || ""}>
                  <b>{STEP_LABEL[n] || n}</b>
                  <span className="small">{t.status}{t.attempts > 1 ? ` · lần ${t.attempts}` : ""}{took != null ? ` · ${took}s` : ""}</span>
                  {t.worker && <span className="small muted">{t.worker}</span>}
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </section>
  );
}

function Upload() {
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState("");
  const [desc, setDesc] = useState("");
  const [channel, setChannel] = useState(() => localStorage.getItem("channel") || "khách");
  const [prog, setProg] = useState<Progress | null>(null);
  const [state, setState] = useState<"idle" | "sending" | "paused" | "done" | "error">("idle");
  const [msg, setMsg] = useState("");
  const [videoId, setVideoId] = useState<number | null>(null);
  const ctl = useRef<AbortController | null>(null);
  const t0 = useRef(0);
  const saved = file ? savedFor(file) : null;

  const go = async () => {
    if (!file) return;
    setMsg(""); setState("sending");
    localStorage.setItem("channel", channel);
    ctl.current = new AbortController();
    t0.current = performance.now();
    try {
      let s = savedFor(file);
      if (!s) {
        const c = await api.create({ title: title || file.name, description: desc, channel, filename: file.name, size: file.size });
        s = await startUpload(file, c.video.id, c.upload.start_url, c.upload.parts_base, c.upload.part_size);
      }
      setVideoId(s.videoId);
      await sendParts(file, s, setProg, ctl.current.signal);
      setState("done");
    } catch (e: any) {
      if (e?.name === "AbortError") { setState("paused"); setMsg("Đã dừng. Bấm tiếp tục: chỉ những phần còn thiếu được gửi lại."); }
      else { setState("error"); setMsg(String(e.message || e)); }
    }
  };
  const elapsed = (performance.now() - t0.current) / 1000;
  const pct = prog ? Math.round((prog.sent / prog.total) * 100) : 0;

  return (
    <div className="upload">
      <section className="panel">
        <h3>Đăng video</h3>
        <label>File video <input type="file" accept="video/*" onChange={(e) => { setFile(e.target.files?.[0] || null); setProg(null); setState("idle"); setVideoId(null); }} /></label>
        {saved && state === "idle" && <p className="note">File này đã upload dở (video #{saved.videoId}). Bấm gửi để tiếp tục từ chỗ đã dừng. <button className="link" onClick={() => { forget(file!); setFile(null); }}>Bỏ, làm lại từ đầu</button></p>}
        <label>Tiêu đề <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder={file?.name || ""} /></label>
        <label>Mô tả <textarea value={desc} onChange={(e) => setDesc(e.target.value)} rows={2} /></label>
        <label>Kênh <input value={channel} onChange={(e) => setChannel(e.target.value)} /></label>
        <div className="row">
          <button disabled={!file || state === "sending" || state === "done"} onClick={go}>{state === "paused" || saved ? "Tiếp tục gửi" : "Gửi"}</button>
          <button disabled={state !== "sending"} onClick={() => ctl.current?.abort()}>Dừng (giả lập rớt mạng)</button>
        </div>
        {prog && (
          <>
            <div className="bar"><div style={{ width: `${pct}%` }} /></div>
            <p className="small">
              {fmtBytes(prog.sent)} / {fmtBytes(prog.total)} ({pct}%) · phần {prog.done}/{prog.parts}
              {prog.resumed > 0 && ` · ${prog.resumed} phần đã có sẵn từ lần trước`}
              {prog.retries > 0 && ` · ${prog.retries} lần gửi lại`}
              {state === "sending" && elapsed > 0.5 && ` · ${fmtBytes(prog.sent / elapsed)}/s`}
            </p>
          </>
        )}
        {msg && <p className={state === "error" ? "error" : "note"}>{msg}</p>}
        <p className="small muted">File đi thẳng từ trình duyệt tới kho lưu trữ qua đường link có chữ ký, chia thành từng phần 5 MB, gửi 3 phần song song. API không nhận byte video nào.</p>
      </section>
      {videoId != null && <Processing id={videoId} />}
    </div>
  );
}

function Processing({ id }: { id: number }) {
  const { data } = usePoll(() => api.get(id), 1000, [id]);
  if (!data) return null;
  return (
    <section className="panel">
      <h3>Video #{id}: {data.video.status}</h3>
      <Graph tasks={data.tasks} />
      {data.video.status === "ready" && <a href={`#/v/${id}`}>Xem video →</a>}
      {data.video.error && <p className="error">{data.video.error}</p>}
    </section>
  );
}

function Pipeline() {
  const { data, err } = usePoll(() => api.pipeline(), 1000);
  if (err) return <p className="error">Lỗi: {err}</p>;
  if (!data) return <p className="muted">Đang tải…</p>;
  return (
    <div className="pipeline">
      <section className="panel">
        <h3>Hàng đợi và worker</h3>
        <div className="stats">
          <div><b>{data.queue.length}</b><span>tin trong stream</span></div>
          <div><b>{data.queue.pending}</b><span>đang được xử lý</span></div>
          <div><b>{data.queue.lag ?? "–"}</b><span>chưa ai nhận</span></div>
          <div><b>{data.views_pending}</b><span>lượt xem chờ ghi</span></div>
        </div>
        <table className="tbl">
          <thead><tr><th>Worker</th><th>Đang làm</th><th>Từ</th></tr></thead>
          <tbody>{data.workers.map((w: any) => <tr key={w.name}><td>{w.name}</td><td>{w.task || <span className="muted">rảnh</span>}</td><td>{w.since_s}s</td></tr>)}</tbody>
        </table>
      </section>
      <section className="panel">
        <h3>Trạng thái các bước</h3>
        <div className="chips">{Object.entries(data.tasks).map(([k, n]) => <span key={k} className={`chip s-${k}`}>{k}: {String(n)}</span>)}</div>
        <div className="chips">{Object.entries(data.videos).map(([k, n]) => <span key={k} className="chip">video {k}: {String(n)}</span>)}</div>
      </section>
      <section className="panel wide">
        <h3>Bước vừa xong</h3>
        <table className="tbl">
          <thead><tr><th>Video</th><th>Bước</th><th>Kết quả</th><th>Chờ</th><th>Chạy</th><th>Lần</th><th>Worker</th></tr></thead>
          <tbody>{data.recent.map((t: any, i: number) => (
            <tr key={i}><td><a href={`#/v/${t.video_id}`}>#{t.video_id}</a></td><td>{STEP_LABEL[t.name] || t.name}</td>
              <td className={`s-${t.status}`}>{t.status}</td><td>{t.waited_s}s</td><td>{t.took_s}s</td><td>{t.attempts}</td><td className="small">{t.worker}</td></tr>
          ))}</tbody>
        </table>
      </section>
    </div>
  );
}
