import { useState } from "react";

export type Bar = { label: string; parts: { value: number; cls: string; name: string }[]; mark?: boolean };

/** Stacked bars, one per minute. Hover a bar to read its parts. */
export default function Bars({ bars, height = 180 }: { bars: Bar[]; height?: number }) {
  const [hover, setHover] = useState<number | null>(null);
  const W = 640, H = height, pad = 28;
  const max = Math.max(1, ...bars.map((b) => b.parts.reduce((s, p) => s + p.value, 0)));
  const bw = bars.length ? (W - pad) / bars.length : 0;
  const shown = hover ?? bars.length - 1;
  return (
    <div className="bars">
      <svg viewBox={`0 0 ${W} ${H + 18}`} onMouseLeave={() => setHover(null)}>
        {[0, 0.5, 1].map((f) => (
          <g key={f}>
            <line className="grid" x1={pad} x2={W} y1={H - f * H + 1} y2={H - f * H + 1} />
            <text className="axis" x={pad - 4} y={H - f * H + 4} textAnchor="end">{Math.round(max * f)}</text>
          </g>
        ))}
        {bars.map((b, i) => {
          let y = H;
          return (
            <g key={b.label} onMouseEnter={() => setHover(i)} className={i === shown ? "on" : ""}>
              <rect x={pad + i * bw} y={0} width={bw} height={H} fill="transparent" />
              {b.parts.map((p) => {
                const h = (p.value / max) * H;
                y -= h;
                return <rect key={p.name} className={p.cls} x={pad + i * bw + 1} y={y} width={Math.max(1, bw - 2)} height={h} />;
              })}
              {b.mark && <circle className="mark" cx={pad + i * bw + bw / 2} cy={H + 8} r={3} />}
              {(i % Math.ceil(bars.length / 8) === 0) && (
                <text className="axis" x={pad + i * bw + bw / 2} y={H + 16} textAnchor="middle">{b.label}</text>
              )}
            </g>
          );
        })}
      </svg>
      {bars[shown] && (
        <div className="legend">
          <b>{bars[shown].label}</b>
          {bars[shown].parts.map((p) => (
            <span key={p.name}><i className={p.cls} />{p.name}: {p.value.toLocaleString("vi-VN")}</span>
          ))}
        </div>
      )}
    </div>
  );
}
