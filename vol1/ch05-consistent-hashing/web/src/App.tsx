import { useCallback, useEffect, useState } from "react";
import { api, colorOf, type KeyView, type Lookup, type Rebalance, type RingView } from "./api";
import RingDiagram from "./RingView";
import Simulator from "./Simulator";

export default function App() {
  const [tab, setTab] = useState<"live" | "sim">("live");
  return (
    <div className="page">
      <header>
        <h1>Chương 5 · Băm nhất quán (consistent hashing)</h1>
        <p className="lead">
          Một router Go chia key cho các cache node bằng vòng băm. Thêm hoặc bớt node để xem chỉ một phần nhỏ key phải
          chuyển chỗ, và so sánh với cách chia <code>hash % N</code>.
        </p>
        <nav className="tabs">
          <button className={tab === "live" ? "active" : ""} onClick={() => setTab("live")}>Cụm đang chạy</button>
          <button className={tab === "sim" ? "active" : ""} onClick={() => setTab("sim")}>Mô phỏng so sánh</button>
        </nav>
      </header>
      {tab === "live" ? <Live /> : <Simulator />}
    </div>
  );
}

function Live() {
  const [ring, setRing] = useState<RingView | null>(null);
  const [keys, setKeys] = useState<KeyView[]>([]);
  const [total, setTotal] = useState(0);
  const [lookup, setLookup] = useState<Lookup | null>(null);
  const [probe, setProbe] = useState("user:00042");
  const [value, setValue] = useState("");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState("");
  const [report, setReport] = useState<Rebalance | null>(null);

  const refresh = useCallback(async () => {
    try {
      const [r, k] = await Promise.all([
        api<RingView>("/api/ring"),
        api<{ total: number; keys: KeyView[] }>("/api/keys?limit=600"),
      ]);
      setRing(r);
      setKeys(k.keys);
      setTotal(k.total);
      if (r.last_rebalance) setReport(r.last_rebalance);
    } catch (e) {
      setMsg(`Không gọi được router: ${e}`);
    }
  }, []);

  useEffect(() => {
    refresh();
    const t = setInterval(refresh, 3000);
    return () => clearInterval(t);
  }, [refresh]);

  const act = async (label: string, fn: () => Promise<unknown>) => {
    setBusy(label);
    setMsg("");
    try {
      const out = await fn();
      if (out && typeof out === "object" && "reason" in out) setReport(out as Rebalance);
    } catch (e) {
      setMsg(String(e));
    }
    setBusy("");
    await refresh();
  };

  const join = (name: string, weight = 1) =>
    act(`join-${name}`, () =>
      api<Rebalance>("/api/nodes", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name, weight }) }));
  const leave = (name: string) => act(`leave-${name}`, () => api<Rebalance>(`/api/nodes/${name}`, { method: "DELETE" }));

  const doLookup = async () => {
    if (!probe) return;
    type Read = { lookup: Lookup; value?: string; served_by?: string };
    const r: Read = await api<Read>(`/api/kv/${encodeURIComponent(probe)}`).catch(async () => ({
      lookup: await api<Lookup>(`/api/lookup/${encodeURIComponent(probe)}`),
    }));
    setLookup(r.lookup);
    setMsg(r.served_by ? `"${probe}" = "${r.value}" (đọc từ ${r.served_by})` : `"${probe}" chưa có giá trị. Chủ sẽ là: ${r.lookup.owners.join(", ")}`);
  };
  const doPut = () =>
    act("put", async () => {
      const r = await api<{ lookup: Lookup; acks: string[] }>(`/api/kv/${encodeURIComponent(probe)}`, { method: "PUT", body: value });
      setLookup(r.lookup);
      setTimeout(() => setMsg(`Đã ghi "${probe}" vào ${r.acks.join(" và ")}`), 0);
    });

  if (!ring) return <div className="card">{msg || "Đang tải…"}</div>;
  const names = ring.nodes.map((n) => n.name);
  const misplaced = keys.filter((k) => k.holders.join() !== [...k.owners].sort().join()).length;

  return (
    <>
      <div className="live">
        <div className="card">
          <RingDiagram ring={ring} keys={keys} lookup={lookup} />
          <p className="muted small">
            Vạch màu ở vòng ngoài là các điểm ảo (vnode) của mỗi node. Chấm bên trong là key, tô màu theo chủ chính.
            {total > keys.length && ` Đang vẽ ${keys.length}/${total} key.`}
            {misplaced > 0 && <span className="no"> {misplaced} key đang nằm sai chỗ (viền đỏ).</span>}
          </p>
        </div>

        <div>
          <div className="card">
            <h2>Các node</h2>
            {ring.mode === "discovery" && (
              <p className="small muted">
                Router đang tự tìm node qua Kubernetes, nên thêm/bớt bằng{" "}
                <code>kubectl -n sd-ch05 scale statefulset cache --replicas=5</code> thay vì nút bấm.
              </p>
            )}
            <table>
              <thead><tr><th>Node</th><th>Trạng thái</th><th>Trọng số</th><th>Phần vòng</th><th>Số key</th><th></th></tr></thead>
              <tbody>
                {ring.nodes.map((n) => (
                  <tr key={n.name} className={n.in_ring ? "" : "spare"}>
                    <td><span className="dot" style={{ background: colorOf(n.name, names) }} />{n.name}</td>
                    <td>
                      {!n.up ? <span className="no">sập</span> : n.in_ring ? <span className="ok">trong vòng</span> : <span className="muted">dự phòng</span>}
                    </td>
                    <td>
                      {n.in_ring ? (
                        <select value={n.weight} disabled={!!busy || ring.mode === "discovery"} onChange={(e) => join(n.name, +e.target.value)}>
                          {[1, 2, 3].map((w) => <option key={w} value={w}>×{w}</option>)}
                        </select>
                      ) : "—"}
                    </td>
                    <td>{n.in_ring ? `${(n.share * 100).toFixed(1)}%` : "—"}</td>
                    <td>{n.keys >= 0 ? n.keys : "?"}</td>
                    <td>
                      {n.in_ring ? (
                        <button disabled={!!busy || ring.mode === "discovery"} onClick={() => leave(n.name)}>{busy === `leave-${n.name}` ? "…" : "Bỏ khỏi vòng"}</button>
                      ) : (
                        <button disabled={!!busy || !n.up || ring.mode === "discovery"} onClick={() => join(n.name)}>{busy === `join-${n.name}` ? "…" : "Thêm vào vòng"}</button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="muted small">
              Số key gồm cả bản sao, nên tổng gấp {ring.replicas} lần số key thật. Tắt hẳn một node
              (<code>docker compose stop node-2</code>) để xem router tự loại nó và chép lại bản sao.
            </p>
          </div>

          <div className="card">
            <h2>Dữ liệu</h2>
            <div className="controls">
              <button className="primary" disabled={!!busy} onClick={() => act("seed", () => api("/api/seed?count=1000", { method: "POST" }))}>
                {busy === "seed" ? "Đang ghi…" : "Ghi 1.000 key mẫu"}
              </button>
              <button disabled={!!busy} onClick={() => act("clear", () => api("/api/clear", { method: "POST" }))}>Xoá hết</button>
              <button disabled={!!busy} onClick={() => act("repair", () => api<Rebalance>("/api/rebalance", { method: "POST" }))}>Sửa lệch (rebalance)</button>
            </div>
            <div className="controls" style={{ marginTop: 12 }}>
              <input value={probe} onChange={(e) => setProbe(e.target.value)} placeholder="key" />
              <input value={value} onChange={(e) => setValue(e.target.value)} placeholder="giá trị" />
              <button onClick={doLookup}>Đọc / tra chủ</button>
              <button disabled={!value || !!busy} onClick={doPut}>Ghi</button>
            </div>
            {lookup && (
              <p className="small">
                <code>{lookup.key}</code> → hash <code>{lookup.hash}</code> ({(lookup.pos * 100).toFixed(2)}% vòng) → chủ:{" "}
                {lookup.owners.map((o, i) => (
                  <b key={o} style={{ color: colorOf(o, names) }}>{i ? ", " : ""}{o}{i === 0 ? " (chính)" : ""}</b>
                ))}
              </p>
            )}
            {msg && <p className="small">{msg}</p>}
          </div>

          {report && (
            <div className="card">
              <h2>Lần cân bằng lại gần nhất</h2>
              <p className="small muted">{report.reason} · {new Date(report.at).toLocaleTimeString()} · {report.duration_ms} ms</p>
              <div className="stats">
                <Stat label="Key đổi chủ chính" value={report.keys_moved}
                  sub={report.scanned_keys ? `${((100 * report.keys_moved) / report.scanned_keys).toFixed(1)}% của ${report.scanned_keys}` : ""} />
                <Stat label="Bản sao đã chép" value={report.copies} />
                <Stat label="Bản sao đã xoá" value={report.deletes} />
                <Stat label="Lỗi" value={report.failures} bad={report.failures > 0} />
              </div>
              <p className="small muted">
                Với {report.ring_nodes.length} node, thêm hay bớt 1 node lý tưởng chỉ làm khoảng{" "}
                {(100 / Math.max(report.ring_nodes.length, 1)).toFixed(0)}% key đổi chủ. Cách <code>hash % N</code> sẽ là khoảng 75–80%.
              </p>
            </div>
          )}
        </div>
      </div>
    </>
  );
}

function Stat({ label, value, sub, bad }: { label: string; value: number; sub?: string; bad?: boolean }) {
  return (
    <div className="stat">
      <div className={`num ${bad ? "no" : ""}`}>{value.toLocaleString()}</div>
      <div className="small muted">{label}</div>
      {sub && <div className="small">{sub}</div>}
    </div>
  );
}
