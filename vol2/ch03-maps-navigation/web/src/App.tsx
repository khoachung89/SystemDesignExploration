import { useEffect, useRef, useState } from "react";
import MapView from "./MapView";
import * as api from "./api";
import type { Hit, Jam, Pt, Route } from "./api";
import { km, minutes } from "./geo";

type Mode = "route" | "jam";

function SearchBox(props: { label: string; value?: Pt; onPick: (p: Pt) => void }) {
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<Hit[]>([]);
  useEffect(() => {
    if (props.value?.label) setQ(props.value.label);
  }, [props.value]);
  useEffect(() => {
    if (q.trim().length < 2 || q === props.value?.label) {
      setHits([]);
      return;
    }
    const t = setTimeout(() => api.search(q).then(setHits).catch(() => setHits([])), 180);
    return () => clearTimeout(t);
  }, [q, props.value]);
  return (
    <div className="search">
      <span className="tag">{props.label}</span>
      <input value={q} placeholder="Gõ tên phố hoặc địa điểm, hoặc bấm lên bản đồ" onChange={(e) => setQ(e.target.value)} />
      {hits.length > 0 && (
        <ul>
          {hits.map((h) => (
            <li key={`${h.kind}${h.name}`} onClick={() => { props.onPick({ lat: h.lat, lng: h.lng, label: h.name }); setHits([]); }}>
              <b>{h.name}</b> <small>{h.kind}</small>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export default function App() {
  const [center, setCenter] = useState<[number, number]>([21.03, 105.84]);
  const [zoom, setZoom] = useState(13);
  const [a, setA] = useState<Pt>();
  const [b, setB] = useState<Pt>();
  const [best, setBest] = useState<Route>();
  const [plain, setPlain] = useState<Route>();
  const [err, setErr] = useState("");
  const [mode, setMode] = useState<Mode>("route");
  const [jams, setJams] = useState<Jam[]>([]);
  const [showTraffic, setShowTraffic] = useState(true);
  const [tick, setTick] = useState(0);
  const [stats, setStats] = useState<Record<string, number>>({});
  const [follow, setFollow] = useState(false);
  const [liveEta, setLiveEta] = useState<number>();
  const [better, setBetter] = useState<Route>();
  const followed = useRef<Route | undefined>(undefined);

  useEffect(() => {
    api.manifest().then((m) => setCenter([(m.bbox[0] + m.bbox[2]) / 2, (m.bbox[1] + m.bbox[3]) / 2])).catch(() => {});
    const load = () => {
      api.jams().then(setJams).catch(() => {});
      api.traffic().then(setStats).catch(() => {});
      setTick((t) => t + 1);
    };
    load();
    const id = setInterval(load, 10000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    if (!a || !b) return;
    setErr("");
    Promise.all([api.route(a, b, true), api.route(a, b, false)])
      .then(([r1, r2]) => { setBest(r1); setPlain(r2); setBetter(undefined); setLiveEta(undefined); followed.current = r1; })
      .catch((e) => { setErr(String(e.message ?? e)); setBest(undefined); setPlain(undefined); });
  }, [a, b]);

  // Follow mode: re-price the chosen path every 10 s, and look for a faster one.
  useEffect(() => {
    if (!follow || !a || !b) return;
    const id = setInterval(async () => {
      const cur = followed.current;
      if (!cur) return;
      const now = await api.eta(cur.edges).catch(() => undefined);
      if (now === undefined) return;
      setLiveEta(now);
      const fresh = await api.route(a, b, true).catch(() => undefined);
      setBetter(fresh && fresh.duration_s < now - 60 ? fresh : undefined);
    }, 10000);
    return () => clearInterval(id);
  }, [follow, a, b]);

  const pick = (lat: number, lng: number) => {
    if (mode === "jam") {
      api.addJam(lat, lng, 500).then(() => api.jams().then(setJams)).catch((e) => setErr(String(e.message ?? e)));
      return;
    }
    const p = { lat, lng, label: `${lat.toFixed(4)}, ${lng.toFixed(4)}` };
    if (!a || (a && b)) { setA(p); setB(undefined); setBest(undefined); setPlain(undefined); }
    else setB(p);
  };

  const delay = best ? best.duration_s - best.freeflow_s : 0;

  return (
    <div className="app">
      <aside>
        <header>
          <h1>Lối Đi</h1>
          <p>Bản đồ và tìm đường trong một thành phố dựng sẵn</p>
        </header>
        <SearchBox label="A" value={a} onPick={(p) => { setA(p); setCenter([p.lat, p.lng]); }} />
        <SearchBox label="B" value={b} onPick={(p) => { setB(p); setCenter([p.lat, p.lng]); }} />
        <div className="modes">
          <button className={mode === "route" ? "on" : ""} onClick={() => setMode("route")}>Chọn điểm</button>
          <button className={mode === "jam" ? "on" : ""} onClick={() => setMode("jam")}>Gây kẹt xe</button>
          <label><input type="checkbox" checked={showTraffic} onChange={(e) => setShowTraffic(e.target.checked)} /> Lớp giao thông</label>
        </div>
        {err && <p className="err">{err}</p>}
        {best && (
          <section className="card">
            <div className="big">{minutes(best.duration_s)} <small>{km(best.distance_m)}</small></div>
            <p>
              Nếu đường trống: {minutes(best.freeflow_s)}
              {delay > 30 && <span className="late"> · chậm hơn {minutes(delay)} vì kẹt</span>}
            </p>
            {plain && plain.edges.join() !== best.edges.join() && (
              <p className="alt">Đường ngắn nhất theo tốc độ giới hạn (nét đứt) hiện mất {minutes(plain.duration_s)} nếu trống, nên tôi chọn đường khác.</p>
            )}
            <label className="follow"><input type="checkbox" checked={follow} onChange={(e) => setFollow(e.target.checked)} /> Theo dõi chuyến đi (tính lại mỗi 10 giây)</label>
            {follow && liveEta !== undefined && <p>Thời gian còn lại trên đường đang đi: <b>{minutes(liveEta)}</b></p>}
            {better && (
              <p className="better">
                Có đường nhanh hơn: {minutes(better.duration_s)}.{" "}
                <button onClick={() => { setBest(better); followed.current = better; setBetter(undefined); }}>Đổi đường</button>
              </p>
            )}
            <ol className="steps">
              {best.steps.map((s, i) => (
                <li key={i}><span>{s.name}</span><small>{km(s.distance_m)} · {minutes(s.duration_s)}</small></li>
              ))}
            </ol>
            <p className="meta">
              {best.tiles_used} ô dữ liệu · {best.nodes_expanded} nút đã duyệt · {best.live_segments} đoạn có số liệu thật · {best.compute_ms} ms
              {best.router && ` · ${best.router}`}
            </p>
          </section>
        )}
        {jams.length > 0 && (
          <section className="card">
            <h3>Vùng kẹt đang có</h3>
            <ul className="jams">
              {jams.map((j) => (
                <li key={j.id}>
                  {j.lat.toFixed(4)}, {j.lng.toFixed(4)} · {j.radius_m} m · còn {minutes(Math.max(0, j.until - Date.now() / 1000))}
                  <button onClick={() => api.clearJam(j.id).then(() => api.jams().then(setJams))}>Gỡ</button>
                </li>
              ))}
            </ul>
          </section>
        )}
        <footer>
          {stats.matched !== undefined && <span>{stats.matched} điểm GPS đã khớp · {stats.segments_known ?? 0} đoạn có tốc độ · hàng đợi trễ {stats.lag ?? 0}</span>}
        </footer>
      </aside>
      <main>
        <MapView center={center} zoom={zoom} onView={(c, z) => { setCenter(c); setZoom(z); }} onPick={pick}
          showTraffic={showTraffic} trafficTick={tick} a={a} b={b} best={best} plain={plain} jams={jams} />
        <div className="hint">{mode === "jam" ? "Bấm lên bản đồ để tạo một vùng kẹt bán kính 500 m" : "Bấm để đặt A rồi B · kéo để di chuyển · cuộn để phóng to"}</div>
      </main>
    </div>
  );
}
