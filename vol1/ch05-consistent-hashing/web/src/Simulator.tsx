import { useEffect, useState } from "react";
import { api, type SimReport } from "./api";

const LABEL: Record<string, string> = {
  modulo: "hash % N",
  ring: "Vòng băm + vnode",
  rendezvous: "Rendezvous (HRW)",
};

export default function Simulator() {
  const [nodes, setNodes] = useState(4);
  const [vnodes, setVnodes] = useState(100);
  const [keys, setKeys] = useState(20000);
  const [rep, setRep] = useState<SimReport | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  const run = async () => {
    setBusy(true);
    setErr("");
    try {
      setRep(await api<SimReport>(`/api/simulate?nodes=${nodes}&vnodes=${vnodes}&keys=${keys}`));
    } catch (e) {
      setErr(String(e));
    }
    setBusy(false);
  };
  useEffect(() => { run(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <>
      <div className="card">
        <h2>So sánh 3 cách chia key</h2>
        <p className="muted">
          Chạy trên router, không đụng dữ liệu thật. Mỗi cách chia {keys.toLocaleString()} key giả cho N node, rồi đếm bao
          nhiêu key đổi chủ khi thêm 1 node hoặc bớt 1 node.
        </p>
        <div className="controls">
          <label>Số node <input type="number" min={2} max={50} value={nodes} onChange={(e) => setNodes(+e.target.value)} /></label>
          <label>vnode mỗi node <input type="number" min={1} max={1000} value={vnodes} onChange={(e) => setVnodes(+e.target.value)} /></label>
          <label>Số key <input type="number" min={100} max={200000} step={1000} value={keys} onChange={(e) => setKeys(+e.target.value)} /></label>
          <button className="primary" onClick={run} disabled={busy}>{busy ? "Đang chạy…" : "Chạy mô phỏng"}</button>
        </div>
        {err && <p className="no">{err}</p>}
      </div>

      {rep && (
        <>
          <div className="card">
            <table>
              <thead>
                <tr>
                  <th>Cách chia</th><th>Độ lệch chuẩn tải</th><th>Node nặng nhất / trung bình</th>
                  <th>Key đổi chủ khi thêm 1 node</th><th>… khi bớt 1 node</th><th>Thời gian tra 1 key</th>
                </tr>
              </thead>
              <tbody>
                {rep.results.map((r) => (
                  <tr key={r.strategy}>
                    <td><b>{LABEL[r.strategy]}</b></td>
                    <td>{r.stddev_pct}%</td>
                    <td>{r.max_over_mean.toFixed(2)}×</td>
                    <td className={r.moved_on_add_pct > 2 * r.ideal_move_pct ? "no" : "ok"}>
                      {r.moved_on_add_pct}% <span className="muted">(lý tưởng {r.ideal_move_pct}%)</span>
                    </td>
                    <td>{r.moved_on_remove_pct}%</td>
                    <td>{Math.round(r.lookup_ns)} ns</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="card grid3">
            {rep.results.map((r) => {
              const max = Math.max(...Object.values(r.per_node));
              const mean = rep.params.keys / rep.params.nodes;
              return (
                <div key={r.strategy}>
                  <h3>{LABEL[r.strategy]}</h3>
                  {Object.entries(r.per_node).sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true })).map(([n, c]) => (
                    <div key={n} className="bar-row">
                      <span>{n}</span>
                      <div className="bar"><div style={{ width: `${(100 * c) / max}%` }} /></div>
                      <span className={Math.abs(c - mean) / mean > 0.2 ? "no" : ""}>{c}</span>
                    </div>
                  ))}
                </div>
              );
            })}
          </div>

          <div className="card">
            <h2>Thêm vnode thì tải đều hơn bao nhiêu?</h2>
            <p className="muted">Độ lệch chuẩn phần vòng mỗi node sở hữu, trung bình trên 8 cụm đặt tên khác nhau, với {rep.params.nodes} node.</p>
            <Sweep data={rep.vnode_sweep} />
          </div>
        </>
      )}
    </>
  );
}

function Sweep({ data }: { data: SimReport["vnode_sweep"] }) {
  const W = 640, H = 220, L = 50, B = 30;
  const maxY = Math.max(...data.map((d) => d.stddev_pct), 10);
  const x = (v: number) => L + ((Math.log10(v) - 0) / Math.log10(500)) * (W - L - 20);
  const y = (p: number) => H - B - (p / maxY) * (H - B - 10);
  const path = data.map((d, i) => `${i ? "L" : "M"} ${x(d.vnodes)} ${y(d.stddev_pct)}`).join(" ");
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="sweep">
      <line x1={L} y1={H - B} x2={W - 10} y2={H - B} className="axis" />
      <line x1={L} y1={10} x2={L} y2={H - B} className="axis" />
      <path d={path} className="line" />
      {data.map((d) => (
        <g key={d.vnodes}>
          <circle cx={x(d.vnodes)} cy={y(d.stddev_pct)} r={4} className="pt" />
          <text x={x(d.vnodes)} y={y(d.stddev_pct) - 9} className="val">{d.stddev_pct}%</text>
          <text x={x(d.vnodes)} y={H - B + 16} className="tick">{d.vnodes}</text>
        </g>
      ))}
      <text x={W / 2} y={H - 2} className="tick">vnode mỗi node (thang log)</text>
    </svg>
  );
}
