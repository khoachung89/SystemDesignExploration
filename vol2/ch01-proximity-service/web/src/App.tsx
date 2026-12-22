import { useCallback, useEffect, useRef, useState } from "react";
import * as api from "./api";
import type { Algo, BBox, DensityCell, Leaf, Place, Search } from "./api";
import { CATEGORY_COLORS, mToPx, precisionForZoom, toLatLng, toPx, viewBox, type View } from "./map";

const CITIES: { name: string; lat: number; lng: number }[] = [
  { name: "Hà Nội", lat: 21.0285, lng: 105.8542 },
  { name: "TP HCM", lat: 10.7769, lng: 106.7009 },
  { name: "Đà Nẵng", lat: 16.0544, lng: 108.2022 },
  { name: "Hải Phòng", lat: 20.8449, lng: 106.6881 },
  { name: "Cần Thơ", lat: 10.0452, lng: 105.7469 },
];
const RADII = [200, 500, 1000, 2000, 5000, 20000];
type Overlay = "none" | "geohash" | "quadtree";

export default function App() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ w: 800, h: 560 });
  const [view, setView] = useState<View>({ lat: 21.0285, lng: 105.8542, zoom: 900 });
  const [center, setCenter] = useState({ lat: 21.0285, lng: 105.8542 });
  const [radius, setRadius] = useState(500);
  const [algo, setAlgo] = useState<Algo>("geohash");
  const [category, setCategory] = useState("");
  const [overlay, setOverlay] = useState<Overlay>("geohash");
  const [cats, setCats] = useState<Record<string, string>>({});
  const [res, setRes] = useState<Search | null>(null);
  const [compare, setCompare] = useState<Record<string, number>>({});
  const [cells, setCells] = useState<DensityCell[]>([]);
  const [leaves, setLeaves] = useState<Leaf[]>([]);
  const [sel, setSel] = useState<(Place & { cache?: string }) | null>(null);
  const [mode, setMode] = useState<"search" | "add" | "move">("search");
  const [form, setForm] = useState({ name: "", category: "ca-phe", rating: 4.5 });
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");
  const drag = useRef<{ x: number; y: number; moved: boolean } | null>(null);

  useEffect(() => {
    api.categories().then(setCats).catch((e) => setErr(String(e)));
  }, []);

  useEffect(() => {
    const el = canvas.current?.parentElement;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: Math.max(420, Math.min(680, el.clientWidth * 0.68)) }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const runSearch = useCallback(async () => {
    try {
      setErr("");
      setRes(await api.search(center.lat, center.lng, radius, algo, category));
    } catch (e) {
      setErr(String(e));
    }
  }, [center, radius, algo, category]);

  useEffect(() => {
    runSearch();
  }, [runSearch]);

  // Overlay for what is on screen, refetched after the view settles.
  useEffect(() => {
    const t = setTimeout(async () => {
      const b: BBox = viewBox(view, size.w, size.h);
      try {
        if (overlay === "geohash") setCells((await api.density(b, precisionForZoom(view.zoom))).cells);
        if (overlay === "quadtree") setLeaves((await api.quadLeaves(b)).leaves);
      } catch (e) {
        setErr(String(e));
      }
    }, 150);
    return () => clearTimeout(t);
  }, [view, size, overlay, res]);

  // Draw.
  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = size.w * dpr;
    c.height = size.h * dpr;
    const g = c.getContext("2d")!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = "#f4efe4";
    g.fillRect(0, 0, size.w, size.h);
    const px = (lat: number, lng: number) => toPx(view, size.w, size.h, lat, lng);
    const rect = (b: BBox) => {
      const [x1, y1] = px(b.lat_hi, b.lng_lo);
      const [x2, y2] = px(b.lat_lo, b.lng_hi);
      return [x1, y1, x2 - x1, y2 - y1] as const;
    };

    if (overlay === "geohash") {
      const max = Math.max(1, ...cells.map((c) => c.count));
      for (const cell of cells) {
        const a = Math.sqrt(cell.count / max);
        g.fillStyle = `rgba(31, 122, 110, ${0.08 + a * 0.55})`;
        g.fillRect(...rect(cell));
        g.strokeStyle = "rgba(31, 122, 110, 0.35)";
        g.strokeRect(...rect(cell));
      }
      if (precisionForZoom(view.zoom) <= 6 && view.zoom > 300) {
        g.fillStyle = "rgba(20,40,38,0.7)";
        g.font = "11px ui-monospace, monospace";
        for (const cell of cells) {
          const [x, y, w] = rect(cell);
          if (w > 46) g.fillText(cell.hash, x + 3, y + 12);
        }
      }
    }
    if (overlay === "quadtree") {
      g.strokeStyle = "rgba(122, 72, 160, 0.55)";
      for (const l of leaves) {
        const r = rect(l.box);
        g.fillStyle = `rgba(122, 72, 160, ${Math.min(0.35, l.count / 400)})`;
        g.fillRect(...r);
        g.strokeRect(...r);
      }
    }

    // Cells the geohash search actually scanned.
    const scanned = res?.info.cells;
    if (algo === "geohash" && Array.isArray(scanned) && scanned.length && typeof scanned[0] === "object") {
      g.setLineDash([5, 4]);
      g.strokeStyle = "#c2410c";
      g.lineWidth = 1.5;
      for (const b of scanned as BBox[]) g.strokeRect(...rect(b));
      g.setLineDash([]);
      g.lineWidth = 1;
    }

    // Search circle.
    const [cx, cy] = px(center.lat, center.lng);
    g.beginPath();
    g.arc(cx, cy, mToPx(view, radius), 0, Math.PI * 2);
    g.fillStyle = "rgba(232, 170, 66, 0.14)";
    g.fill();
    g.strokeStyle = "#b7791f";
    g.lineWidth = 2;
    g.stroke();
    g.lineWidth = 1;

    for (const p of res?.results ?? []) {
      const [x, y] = px(p.lat, p.lng);
      g.beginPath();
      g.arc(x, y, sel?.id === p.id ? 7 : 5, 0, Math.PI * 2);
      g.fillStyle = CATEGORY_COLORS[p.category] ?? "#444";
      g.fill();
      g.strokeStyle = "#fff";
      g.stroke();
    }
    g.fillStyle = "#1f2a28";
    g.beginPath();
    g.arc(cx, cy, 4, 0, Math.PI * 2);
    g.fill();

    for (const city of CITIES) {
      const [x, y] = px(city.lat, city.lng);
      if (x < -50 || y < -20 || x > size.w + 50 || y > size.h + 20) continue;
      g.font = "600 12px system-ui, sans-serif";
      g.fillStyle = "rgba(31,42,40,0.55)";
      g.fillText(city.name, x + 8, y - 8);
    }
  }, [view, size, cells, leaves, overlay, res, center, radius, sel, algo]);

  const onDown = (e: React.PointerEvent) => {
    drag.current = { x: e.clientX, y: e.clientY, moved: false };
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
  };
  const onMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    if (Math.abs(dx) + Math.abs(dy) > 3) d.moved = true;
    if (!d.moved) return;
    d.x = e.clientX;
    d.y = e.clientY;
    setView((v) => {
      const k = Math.cos((v.lat * Math.PI) / 180);
      return { ...v, lat: v.lat + dy / v.zoom, lng: v.lng - dx / (v.zoom * k) };
    });
  };
  const onUp = async (e: React.PointerEvent) => {
    const d = drag.current;
    drag.current = null;
    if (!d || d.moved) return;
    const r = (e.target as HTMLElement).getBoundingClientRect();
    const [lat, lng] = toLatLng(view, size.w, size.h, e.clientX - r.left, e.clientY - r.top);
    // Clicking a result selects it.
    const hit = (res?.results ?? []).find((p) => {
      const [x, y] = toPx(view, size.w, size.h, p.lat, p.lng);
      return Math.hypot(x - (e.clientX - r.left), y - (e.clientY - r.top)) < 8;
    });
    if (mode === "search" && hit) return pick(hit.id);
    if (mode === "add") return addAt(lat, lng);
    if (mode === "move" && sel) return moveTo(sel.id, lat, lng);
    setCenter({ lat, lng });
  };
  const onWheel = (e: React.WheelEvent) => {
    const f = e.deltaY < 0 ? 1.25 : 0.8;
    setView((v) => ({ ...v, zoom: Math.min(400_000, Math.max(20, v.zoom * f)) }));
  };

  async function pick(id: number) {
    try {
      setSel(await api.detail(id));
    } catch (e) {
      setErr(String(e));
    }
  }
  async function addAt(lat: number, lng: number) {
    if (form.name.trim().length < 2) return setErr("Tên địa điểm cần ít nhất 2 ký tự.");
    try {
      const p = await api.createPlace({ name: form.name.trim(), category: form.category, rating: form.rating, lat, lng });
      setMode("search");
      setCenter({ lat, lng });
      setMsg(`Đã thêm #${p.id}. Tìm geohash thấy ngay, quadtree thấy sau lần dựng lại kế tiếp.`);
      setSel({ ...p });
    } catch (e) {
      setErr(String(e));
    }
  }
  async function moveTo(id: number, lat: number, lng: number) {
    try {
      const p = await api.movePlace(id, lat, lng);
      setMode("search");
      setSel(p);
      setMsg(`Đã dời #${id}.`);
      setTimeout(runSearch, 300);
    } catch (e) {
      setErr(String(e));
    }
  }
  async function remove(id: number) {
    try {
      await api.deletePlace(id);
      setSel(null);
      setMsg(`Đã xoá #${id}.`);
      setTimeout(runSearch, 300);
    } catch (e) {
      setErr(String(e));
    }
  }
  async function runCompare() {
    const out: Record<string, number> = {};
    for (const a of ["geohash", "quadtree", "sql"] as Algo[]) {
      const runs: number[] = [];
      for (let i = 0; i < 5; i++) {
        const r = await api.search(center.lat, center.lng, radius, a, category);
        runs.push(r.info.micros != null ? r.info.micros / 1000 : r.info.ms ?? r.took_ms);
      }
      runs.sort((x, y) => x - y);
      out[a] = runs[2];
    }
    setCompare(out);
  }

  const i = res?.info;
  const serverMs = i ? (i.micros != null ? i.micros / 1000 : i.ms) : undefined;

  return (
    <div className="app">
      <header>
        <div className="brand">
          <span className="pin" aria-hidden>◉</span>
          <div>
            <h1>Quanh Đây</h1>
            <p>Tìm địa điểm gần bạn · Tập 2, chương 1</p>
          </div>
        </div>
        <nav className="cities">
          {CITIES.map((c) => (
            <button
              key={c.name}
              onClick={() => {
                setView((v) => ({ ...v, lat: c.lat, lng: c.lng }));
                setCenter({ lat: c.lat, lng: c.lng });
              }}
            >
              {c.name}
            </button>
          ))}
        </nav>
      </header>

      <main>
        <section className="mapcol">
          <div className="toolbar">
            <label>
              Bán kính
              <select value={radius} onChange={(e) => setRadius(Number(e.target.value))}>
                {RADII.map((r) => (
                  <option key={r} value={r}>
                    {r >= 1000 ? `${r / 1000} km` : `${r} m`}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Loại
              <select value={category} onChange={(e) => setCategory(e.target.value)}>
                <option value="">Tất cả</option>
                {Object.entries(cats).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </label>
            <div className="seg" role="group" aria-label="Thuật toán">
              {(["geohash", "quadtree", "sql"] as Algo[]).map((a) => (
                <button key={a} className={algo === a ? "on" : ""} onClick={() => setAlgo(a)}>
                  {a === "sql" ? "SQL thuần" : a}
                </button>
              ))}
            </div>
            <div className="seg" role="group" aria-label="Lớp phủ">
              {(["none", "geohash", "quadtree"] as Overlay[]).map((o) => (
                <button key={o} className={overlay === o ? "on" : ""} onClick={() => setOverlay(o)}>
                  {o === "none" ? "Không phủ" : o === "geohash" ? "Ô geohash" : "Lá quadtree"}
                </button>
              ))}
            </div>
          </div>
          <div className="mapwrap">
            <canvas
              ref={canvas}
              style={{ width: size.w, height: size.h, cursor: mode === "search" ? "grab" : "crosshair" }}
              onPointerDown={onDown}
              onPointerMove={onMove}
              onPointerUp={onUp}
              onWheel={onWheel}
            />
            {mode !== "search" && (
              <div className="hint">
                {mode === "add" ? "Bấm lên bản đồ để đặt địa điểm mới" : "Bấm vào vị trí mới cho địa điểm"} ·{" "}
                <button onClick={() => setMode("search")}>Huỷ</button>
              </div>
            )}
          </div>
          <p className="help">Kéo để di chuyển, cuộn để phóng to, bấm để đặt tâm tìm kiếm, bấm vào chấm để xem chi tiết.</p>
        </section>

        <aside>
          <div className="card stat">
            <div>
              <b>{res?.results.length ?? 0}</b>
              <span>kết quả</span>
            </div>
            <div>
              <b>{serverMs != null ? serverMs.toFixed(2) : "–"}</b>
              <span>ms trên máy chủ</span>
            </div>
            <div>
              <b>{i?.candidates ?? i?.rows_in_lat_band ?? i?.quad_boxes_visited ?? "–"}</b>
              <span>{i?.algo === "sql" ? "dòng phải lọc" : i?.algo === "quadtree" ? "ô đã ghé" : "ứng viên"}</span>
            </div>
          </div>
          <p className="meta">
            {i?.algo === "geohash" && `Độ chính xác ${i.precision}, ${Array.isArray(i.cells) ? i.cells.length : 0} ô (viền cam).`}
            {i?.algo === "quadtree" && `Cây dựng ${i.quad_age_s?.toFixed(1)} giây trước.`}
            {i?.algo === "sql" && "Postgres lọc theo dải vĩ độ rồi tính khoảng cách."}
            {res?.replica && ` Trả lời bởi ${res.replica}.`}
          </p>
          <button className="ghost" onClick={runCompare}>
            So sánh 3 cách (trung vị 5 lần)
          </button>
          {Object.keys(compare).length > 0 && (
            <ul className="bars">
              {Object.entries(compare).map(([k, v]) => {
                const max = Math.max(...Object.values(compare));
                return (
                  <li key={k}>
                    <span>{k}</span>
                    <i style={{ width: `${Math.max(2, (v / max) * 100)}%` }} />
                    <em>{v.toFixed(2)} ms</em>
                  </li>
                );
              })}
            </ul>
          )}

          {sel && (
            <div className="card sel">
              <h3>{sel.name}</h3>
              <p>
                {cats[sel.category] ?? sel.category} · ★ {Number(sel.rating).toFixed(1)} · #{sel.id}
              </p>
              <p className="meta">
                {sel.lat.toFixed(5)}, {sel.lng.toFixed(5)}
                {sel.cache && ` · bộ nhớ đệm: ${sel.cache === "hit" ? "trúng" : "trượt"}`}
              </p>
              <div className="row">
                <button onClick={() => setMode("move")}>Dời chỗ</button>
                <button className="danger" onClick={() => remove(sel.id)}>
                  Xoá
                </button>
              </div>
            </div>
          )}

          <ol className="results">
            {(res?.results ?? []).map((p) => (
              <li key={p.id} className={sel?.id === p.id ? "on" : ""} onClick={() => pick(p.id)}>
                <span className="dot" style={{ background: CATEGORY_COLORS[p.category] }} />
                <span className="name">{p.name}</span>
                <span className="dist">{fmtM(p.distance_m ?? 0)}</span>
              </li>
            ))}
          </ol>

          <div className="card add">
            <h3>Chủ cửa hàng: thêm địa điểm</h3>
            <input placeholder="Tên" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            <div className="row">
              <select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>
                {Object.entries(cats).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
              <input
                type="number"
                min={1}
                max={5}
                step={0.1}
                value={form.rating}
                onChange={(e) => setForm({ ...form, rating: Number(e.target.value) })}
              />
            </div>
            <button onClick={() => setMode("add")} disabled={form.name.trim().length < 2}>
              Chọn vị trí trên bản đồ
            </button>
          </div>
          {msg && <p className="ok">{msg}</p>}
          {err && <p className="err">{err}</p>}
        </aside>
      </main>
    </div>
  );
}

function fmtM(m: number) {
  return m >= 1000 ? `${(m / 1000).toFixed(2)} km` : `${Math.round(m)} m`;
}
