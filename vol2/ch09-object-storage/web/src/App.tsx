import { useEffect, useState } from "react";
import { api, type Bucket, fmtBytes, post } from "./api";
import Browser from "./Browser";
import Lab from "./Lab";

export default function App() {
  const [tab, setTab] = useState<"browse" | "lab">("browse");
  const [buckets, setBuckets] = useState<Bucket[]>([]);
  const [current, setCurrent] = useState<string>("");
  const [err, setErr] = useState("");
  const [name, setName] = useState("");
  const [durability, setDurability] = useState<"replica3" | "ec4+2">("replica3");
  const [versioning, setVersioning] = useState(false);

  const load = () => api<Bucket[]>("/api/buckets").then((b) => {
    setBuckets(b);
    if (!current && b[0]) setCurrent(b[0].name);
  }).catch((e) => setErr(e.message));
  useEffect(() => { load(); }, []);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    try {
      await post("/api/buckets", { name, durability, versioning });
      setCurrent(name); setName(""); setErr(""); load();
    } catch (e) { setErr((e as Error).message); }
  }

  async function toggleVersioning(b: Bucket) {
    await api(`/api/buckets/${b.name}`, { method: "PATCH", body: JSON.stringify({ versioning: !b.versioning }) });
    load();
  }

  const b = buckets.find((x) => x.name === current);
  return (
    <div className="app">
      <header>
        <span className="brand">Hầm Chứa</span>
        <nav>
          <button className={tab === "browse" ? "on" : ""} onClick={() => setTab("browse")}>Bucket</button>
          <button className={tab === "lab" ? "on" : ""} onClick={() => setTab("lab")}>Phòng thí nghiệm</button>
        </nav>
        <span className="sub">lưu trữ đối tượng · T2 ch09</span>
      </header>
      {err && <div className="flash err" onClick={() => setErr("")}>{err}</div>}
      {tab === "browse" ? (
        <main>
          <aside>
            <h3>Bucket</h3>
            {buckets.map((x) => (
              <button key={x.name} className={x.name === current ? "on" : ""} onClick={() => setCurrent(x.name)}>
                <span>{x.name}</span>
                <small>{x.durability === "ec4+2" ? "mã xóa 4+2" : "3 bản sao"} · {x.objects} · {fmtBytes(x.bytes)}</small>
              </button>
            ))}
            <form onSubmit={create} className="newbucket">
              <input placeholder="tên bucket mới" value={name} onChange={(e) => setName(e.target.value)} />
              <select value={durability} onChange={(e) => setDurability(e.target.value as "replica3")}>
                <option value="replica3">3 bản sao (chi phí ×3)</option>
                <option value="ec4+2">mã xóa 4+2 (chi phí ×1,5)</option>
              </select>
              <label><input type="checkbox" checked={versioning} onChange={(e) => setVersioning(e.target.checked)} /> giữ phiên bản</label>
              <button className="primary" disabled={!name}>Tạo</button>
            </form>
          </aside>
          {b ? <Browser bucket={b} onChange={load} onToggleVersioning={() => toggleVersioning(b)} /> : <div className="empty">Tạo một bucket để bắt đầu.</div>}
        </main>
      ) : <Lab buckets={buckets} />}
    </div>
  );
}
