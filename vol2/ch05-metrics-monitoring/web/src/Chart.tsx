import { useEffect, useState } from "react";
import { queryRange, Row } from "./api";

const COLORS = ["#2b6a6e", "#c0612b", "#6b4fa3", "#3d8b3d", "#b03a5b", "#8a7a1d", "#2f5fa8", "#7a4b2a"];

function label(m: Record<string, string>, keys?: string[]) {
  const ks = keys ?? Object.keys(m).filter((k) => k !== "__name__").sort();
  return ks.map((k) => m[k]).filter(Boolean).join(" · ") || "(một chuỗi)";
}

export function fmt(v: number, unit?: string) {
  if (unit === "%") return `${(v * 100).toFixed(v < 0.1 ? 2 : 1)}%`;
  if (unit === "s") return v < 1 ? `${(v * 1000).toFixed(0)} ms` : `${v.toFixed(2)} s`;
  if (unit === "MB") return `${v.toFixed(0)} MB`;
  if (Math.abs(v) >= 1000) return v.toFixed(0);
  return v.toPrecision(3);
}

export default function Chart(props: {
  title: string;
  query: string;
  minutes: number;
  unit?: string;
  threshold?: number;
  legend?: string[];
  tick: number;
}) {
  const { title, query, minutes, unit, threshold, legend, tick } = props;
  const [rows, setRows] = useState<Row[]>([]);
  const [err, setErr] = useState("");
  const [took, setTook] = useState(0);
  const [hover, setHover] = useState<number | null>(null);
  const step = Math.max(5, Math.round((minutes * 60) / 180));

  useEffect(() => {
    let live = true;
    queryRange(query, minutes, step)
      .then((r) => live && (setRows(r.rows), setTook(r.took), setErr("")))
      .catch((e) => live && setErr(String(e.message ?? e)));
    return () => {
      live = false;
    };
  }, [query, minutes, step, tick]);

  const W = 520, H = 170, L = 52, B = 22, T = 8;
  const now = Date.now() / 1000;
  const x0 = now - minutes * 60;
  let max = threshold ?? 0;
  for (const r of rows) for (const [, v] of r.values) if (v > max) max = v;
  if (max <= 0) max = 1;
  max *= 1.1;
  const X = (t: number) => L + ((t - x0) / (now - x0)) * (W - L - 6);
  const Y = (v: number) => T + (1 - v / max) * (H - T - B);

  const hoverT = hover === null ? null : x0 + ((hover - L) / (W - L - 6)) * (now - x0);

  return (
    <div className="chart">
      <div className="chart-head">
        <b>{title}</b>
        <span className="muted">{err ? "" : `${rows.length} chuỗi · ${took.toFixed(1)} ms`}</span>
      </div>
      {err ? (
        <div className="error">{err}</div>
      ) : (
        <svg viewBox={`0 0 ${W} ${H}`} onMouseLeave={() => setHover(null)}
          onMouseMove={(e) => {
            const b = (e.currentTarget as SVGSVGElement).getBoundingClientRect();
            const px = ((e.clientX - b.left) / b.width) * W;
            setHover(px >= L ? px : null);
          }}>
          {[0, 0.5, 1].map((f) => (
            <g key={f}>
              <line x1={L} x2={W - 6} y1={Y(max * f / 1.1)} y2={Y(max * f / 1.1)} className="grid" />
              <text x={L - 4} y={Y(max * f / 1.1) + 4} textAnchor="end" className="axis">{fmt(max * f / 1.1, unit)}</text>
            </g>
          ))}
          {[1, 0.5, 0].map((f) => (
            <text key={f} x={X(now - f * minutes * 60)} y={H - 5} textAnchor="middle" className="axis">
              {f === 0 ? "bây giờ" : `-${Math.round(f * minutes)}′`}
            </text>
          ))}
          {threshold !== undefined && (
            <line x1={L} x2={W - 6} y1={Y(threshold)} y2={Y(threshold)} className="threshold" />
          )}
          {rows.map((r, i) => {
            // Break the line where samples are missing (e.g. an instance was down).
            let d = "";
            let prev = 0;
            for (const [t, v] of r.values) {
              d += `${d && t - prev <= step * 1.5 ? "L" : "M"}${X(t).toFixed(1)},${Y(v).toFixed(1)}`;
              prev = t;
            }
            return <path key={i} d={d} fill="none" stroke={COLORS[i % COLORS.length]} strokeWidth={1.6} />;
          })}
          {hover !== null && <line x1={hover} x2={hover} y1={T} y2={H - B} className="cursor" />}
        </svg>
      )}
      <div className="legend">
        {rows.slice(0, 8).map((r, i) => {
          let v: number | undefined;
          if (hoverT !== null) {
            let best = Infinity;
            for (const [t, val] of r.values) if (Math.abs(t - hoverT) < best) (best = Math.abs(t - hoverT)), (v = val);
          } else v = r.values.at(-1)?.[1];
          return (
            <span key={i}>
              <i style={{ background: COLORS[i % COLORS.length] }} />
              {label(r.metric, legend)} <b>{v === undefined ? "–" : fmt(v, unit)}</b>
            </span>
          );
        })}
      </div>
    </div>
  );
}
