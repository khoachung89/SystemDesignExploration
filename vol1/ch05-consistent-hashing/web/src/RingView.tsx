import { useMemo } from "react";
import { colorOf, type KeyView, type Lookup, type RingView } from "./api";

const SIZE = 440, C = SIZE / 2, R = 180;

// pos is a fraction of the circle; 0 sits at 12 o'clock and positions grow clockwise.
function xy(pos: number, r: number) {
  const a = pos * 2 * Math.PI - Math.PI / 2;
  return { x: C + r * Math.cos(a), y: C + r * Math.sin(a) };
}

function arcPath(from: number, to: number, r: number) {
  const span = (to - from + 1) % 1;
  const a = xy(from, r), b = xy(to, r);
  return `M ${a.x} ${a.y} A ${r} ${r} 0 ${span > 0.5 ? 1 : 0} 1 ${b.x} ${b.y}`;
}

export default function RingDiagram({ ring, keys, lookup }: { ring: RingView; keys: KeyView[]; lookup: Lookup | null }) {
  const all = ring.nodes.map((n) => n.name);
  const firstPoint = useMemo(() => {
    if (!lookup || ring.points.length === 0) return null;
    return ring.points.find((p) => p.pos >= lookup.pos) ?? ring.points[0];
  }, [lookup, ring.points]);

  return (
    <svg viewBox={`0 0 ${SIZE} ${SIZE}`} className="ring">
      <circle cx={C} cy={C} r={R} className="track" />
      {ring.points.map((p, i) => {
        const a = xy(p.pos, R - 9), b = xy(p.pos, R + 9);
        return <line key={i} x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={colorOf(p.node, all)} strokeWidth={1.4} />;
      })}
      {keys.map((k) => {
        const p = xy(k.pos, R - 34);
        const misplaced = k.holders.join() !== [...k.owners].sort().join();
        return (
          <circle key={k.key} cx={p.x} cy={p.y} r={misplaced ? 3.6 : 2.4}
            fill={colorOf(k.owners[0], all)} stroke={misplaced ? "#c0392b" : "none"} strokeWidth={1.5}>
            <title>{`${k.key}\nchủ chính: ${k.owners[0]}\nbản sao: ${k.owners.slice(1).join(", ") || "—"}\nđang nằm ở: ${k.holders.join(", ")}`}</title>
          </circle>
        );
      })}
      {lookup && firstPoint && (
        <g>
          <path d={arcPath(lookup.pos, firstPoint.pos, R + 22)} className="walk" />
          {(() => {
            const k = xy(lookup.pos, R + 22), t = xy(lookup.pos, R + 36);
            return (
              <>
                <circle cx={k.x} cy={k.y} r={6} className="probe" />
                <text x={t.x} y={t.y} className="probe-label">{lookup.key}</text>
              </>
            );
          })()}
        </g>
      )}
      <text x={C} y={C - 8} className="center">{ring.points.length} điểm ảo</text>
      <text x={C} y={C + 14} className="center small">{ring.vnodes} vnode × node · {ring.replicas} bản sao</text>
    </svg>
  );
}
