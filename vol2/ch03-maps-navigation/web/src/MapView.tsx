import { useEffect, useRef, useState } from "react";
import { project, unproject, TILE } from "./geo";
import type { Jam, Pt, Route } from "./api";

type Props = {
  center: [number, number];
  zoom: number;
  onView: (center: [number, number], zoom: number) => void;
  onPick: (lat: number, lng: number) => void;
  showTraffic: boolean;
  trafficTick: number;
  a?: Pt;
  b?: Pt;
  best?: Route;
  plain?: Route;
  jams: Jam[];
};

const cache = new Map<string, HTMLImageElement>();

function img(url: string, redraw: () => void): HTMLImageElement | undefined {
  const hit = cache.get(url);
  if (hit) return hit.complete && hit.naturalWidth ? hit : undefined;
  const el = new Image();
  el.onload = redraw;
  el.src = url;
  cache.set(url, el);
  if (cache.size > 600) cache.delete(cache.keys().next().value as string);
  return undefined;
}

export default function MapView(p: Props) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState<[number, number]>([800, 600]);
  const [, bump] = useState(0);
  const drag = useRef<{ x: number; y: number; moved: boolean } | null>(null);

  useEffect(() => {
    const c = ref.current!;
    const ro = new ResizeObserver(() => setSize([c.clientWidth, c.clientHeight]));
    ro.observe(c);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const c = ref.current!;
    const dpr = window.devicePixelRatio || 1;
    const [w, h] = size;
    c.width = w * dpr;
    c.height = h * dpr;
    const g = c.getContext("2d")!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = "#efe8d6";
    g.fillRect(0, 0, w, h);
    const z = p.zoom;
    const [cx, cy] = project(p.center[0], p.center[1], z);
    const ox = cx - w / 2;
    const oy = cy - h / 2;
    const redraw = () => bump((n) => n + 1);
    const x0 = Math.floor(ox / TILE), x1 = Math.floor((ox + w) / TILE);
    const y0 = Math.floor(oy / TILE), y1 = Math.floor((oy + h) / TILE);
    for (let x = x0; x <= x1; x++)
      for (let y = y0; y <= y1; y++) {
        const base = img(`/tiles/${z}/${x}/${y}.png`, redraw);
        if (base) g.drawImage(base, x * TILE - ox, y * TILE - oy);
        if (p.showTraffic && z >= 13) {
          const t = img(`/traffic/${z}/${x}/${y}.png?t=${p.trafficTick}`, redraw);
          if (t) g.drawImage(t, x * TILE - ox, y * TILE - oy);
        }
      }
    const xy = (lat: number, lng: number) => {
      const [x, y] = project(lat, lng, z);
      return [x - ox, y - oy] as const;
    };
    for (const j of p.jams) {
      const [x, y] = xy(j.lat, j.lng);
      const [ex] = project(j.lat, j.lng + j.radius_m / (111320 * Math.cos((j.lat * Math.PI) / 180)), z);
      g.beginPath();
      g.arc(x, y, Math.max(6, ex - ox - x), 0, Math.PI * 2);
      g.fillStyle = "rgba(190,60,40,.18)";
      g.strokeStyle = "rgba(190,60,40,.7)";
      g.setLineDash([6, 4]);
      g.fill();
      g.stroke();
      g.setLineDash([]);
    }
    const line = (r: Route | undefined, color: string, width: number, dash: number[]) => {
      if (!r || r.points.length < 2) return;
      g.beginPath();
      r.points.forEach(([lat, lng], i) => {
        const [x, y] = xy(lat, lng);
        if (i === 0) g.moveTo(x, y);
        else g.lineTo(x, y);
      });
      g.lineJoin = "round";
      g.lineCap = "round";
      g.strokeStyle = "rgba(255,255,255,.9)";
      g.lineWidth = width + 4;
      g.setLineDash(dash);
      g.stroke();
      g.strokeStyle = color;
      g.lineWidth = width;
      g.stroke();
      g.setLineDash([]);
    };
    line(p.plain, "#8d7fa8", 4, [8, 7]);
    line(p.best, "#1f6f78", 6, []);
    const pin = (pt: Pt | undefined, label: string, color: string) => {
      if (!pt) return;
      const [x, y] = xy(pt.lat, pt.lng);
      g.beginPath();
      g.arc(x, y - 14, 11, 0, Math.PI * 2);
      g.moveTo(x - 6, y - 7);
      g.lineTo(x, y);
      g.lineTo(x + 6, y - 7);
      g.fillStyle = color;
      g.fill();
      g.fillStyle = "#fff";
      g.font = "bold 12px system-ui";
      g.textAlign = "center";
      g.fillText(label, x, y - 10);
    };
    pin(p.a, "A", "#2f7a4f");
    pin(p.b, "B", "#b8452f");
  });

  const toLatLng = (e: { clientX: number; clientY: number }) => {
    const r = ref.current!.getBoundingClientRect();
    const [cx, cy] = project(p.center[0], p.center[1], p.zoom);
    return unproject(cx - r.width / 2 + e.clientX - r.left, cy - r.height / 2 + e.clientY - r.top, p.zoom);
  };

  return (
    <canvas
      ref={ref}
      className="map"
      onPointerDown={(e) => {
        drag.current = { x: e.clientX, y: e.clientY, moved: false };
        (e.target as Element).setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d) return;
        const dx = e.clientX - d.x, dy = e.clientY - d.y;
        if (!d.moved && Math.hypot(dx, dy) < 4) return;
        d.moved = true;
        d.x = e.clientX;
        d.y = e.clientY;
        const [cx, cy] = project(p.center[0], p.center[1], p.zoom);
        p.onView(unproject(cx - dx, cy - dy, p.zoom), p.zoom);
      }}
      onPointerUp={(e) => {
        const d = drag.current;
        drag.current = null;
        if (d && !d.moved) {
          const [lat, lng] = toLatLng(e);
          p.onPick(lat, lng);
        }
      }}
      onWheel={(e) => {
        const z = Math.min(17, Math.max(12, p.zoom + (e.deltaY < 0 ? 1 : -1)));
        if (z === p.zoom) return;
        const [lat, lng] = toLatLng(e);
        const r = ref.current!.getBoundingClientRect();
        const [mx, my] = project(lat, lng, z);
        p.onView(unproject(mx - (e.clientX - r.left) + r.width / 2, my - (e.clientY - r.top) + r.height / 2, z), z);
      }}
    />
  );
}
