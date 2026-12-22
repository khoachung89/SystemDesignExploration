import { useEffect, useState } from "react";
import { api, type Bucket, fmtBytes, post } from "./api";

type NodeStats = { reads: number; writes: number; corrupt_reads: number;
  store: { chunks: number; live_bytes: number; disk_bytes: number; garbage_bytes: number; packs: number } };
type Cluster = {
  nodes: { id: string; healthy: boolean; stats: NodeStats | null }[];
  gc_queue: number; chunks_missing_a_copy: number; suspects: number; last_run: Record<string, Record<string, unknown>>;
};
type Overhead = Record<string, { logical: number; stored: number; chunks: number; ratio?: number }>;
type ReadResult = { size: number; etag_ok: boolean | null; ms: number; tried: string[];
  failed: { node: string; status: number; corrupt: boolean }[]; rebuilt: boolean };

export default function Lab({ buckets }: { buckets: Bucket[] }) {
  const [c, setC] = useState<Cluster | null>(null);
  const [over, setOver] = useState<Overhead | null>(null);
  const [bucket, setBucket] = useState(buckets[0]?.name ?? "");
  const [key, setKey] = useState("");
  const [log, setLog] = useState<string[]>([]);
  const say = (s: string) => setLog((l) => [`${new Date().toLocaleTimeString("vi-VN")}  ${s}`, ...l].slice(0, 40));

  const refresh = () => {
    api<Cluster>("/api/lab/cluster").then(setC).catch(() => {});
    api<Overhead>("/api/lab/overhead").then(setOver).catch(() => {});
  };
  useEffect(() => { refresh(); const t = setInterval(refresh, 2000); return () => clearInterval(t); }, []);
  useEffect(() => { if (!bucket && buckets[0]) setBucket(buckets[0].name); }, [buckets]);

  async function run(label: string, fn: () => Promise<unknown>) {
    try { say(`${label}: ${JSON.stringify(await fn())}`); } catch (e) { say(`${label}: lỗi, ${(e as Error).message}`); }
    refresh();
  }

  async function read() {
    try {
      const r = await api<ReadResult>(`/api/lab/read?bucket=${encodeURIComponent(bucket)}&key=${encodeURIComponent(key)}`);
      const bad = r.failed.map((f) => `${f.node} ${f.corrupt ? "hỏng dữ liệu" : f.status === 503 ? "đang tắt" : f.status}`).join(", ");
      say(`đọc ${key}: ${fmtBytes(r.size)} trong ${r.ms} ms, ${r.etag_ok === null ? "không so được etag (tải nhiều phần)" : r.etag_ok ? "đúng từng byte" : "SAI"}` +
        `${bad ? `; bản lỗi: ${bad}` : ""}${r.rebuilt ? "; đã ghép lại từ mảnh chẵn lẻ" : ""}`);
    } catch (e) { say(`đọc ${key}: ${(e as Error).message}`); }
    refresh();
  }

  return (
    <div className="lab">
      <section>
        <h3>Node dữ liệu</h3>
        <div className="nodes">
          {c?.nodes.map((n) => (
            <div key={n.id} className={`node ${n.healthy ? "up" : "down"}`}>
              <b>{n.id}</b>
              <span>{n.healthy ? "đang chạy" : "tắt"}</span>
              {n.stats && <>
                <small>{n.stats.store.chunks} chunk · {fmtBytes(n.stats.store.live_bytes)}</small>
                <small>đĩa {fmtBytes(n.stats.store.disk_bytes)}, rác {fmtBytes(n.stats.store.garbage_bytes)}</small>
                <small>đọc {n.stats.reads} · ghi {n.stats.writes} · hỏng {n.stats.corrupt_reads}</small>
              </>}
              <button onClick={() => run(`${n.healthy ? "tắt" : "bật"} ${n.id}`, () => post(`/api/lab/nodes/${n.id}/fail`, { on: n.healthy }))}>
                {n.healthy ? "Tắt" : "Bật lại"}
              </button>
            </div>
          ))}
        </div>
        {c && <p className="facts">
          Hàng chờ xóa: <b>{c.gc_queue}</b> · chunk thiếu bản: <b>{c.chunks_missing_a_copy}</b> · chunk bị nghi: <b>{c.suspects}</b>
        </p>}
      </section>

      <section>
        <h3>Thử với một đối tượng</h3>
        <div className="row">
          <select value={bucket} onChange={(e) => setBucket(e.target.value)}>
            {buckets.map((b) => <option key={b.name}>{b.name}</option>)}
          </select>
          <input placeholder="khóa, ví dụ thu-muc/anh.jpg" value={key} onChange={(e) => setKey(e.target.value)} />
        </div>
        <div className="row">
          <button disabled={!key} onClick={read}>Đọc và kiểm tra</button>
          <button disabled={!key} onClick={() => run("làm hỏng bản đầu", () => post("/api/lab/corrupt", { bucket, key, copy: 0 }))}>Làm hỏng bản thứ nhất</button>
          <button disabled={!key} onClick={() => run("làm hỏng bản thứ hai", () => post("/api/lab/corrupt", { bucket, key, copy: 1 }))}>Làm hỏng bản thứ hai</button>
        </div>
        <h3>Bảo trì</h3>
        <div className="row">
          <button onClick={() => run("kiểm tra nhanh", () => post("/api/lab/scrub", { deep: false }))}>Kiểm tra nhanh</button>
          <button onClick={() => run("kiểm tra sâu", () => post("/api/lab/scrub", { deep: true }))}>Kiểm tra sâu (đọc hết)</button>
          <button onClick={() => run("dọn rác", () => post("/api/lab/gc"))}>Xóa chunk không dùng</button>
          <button onClick={() => run("dọn chunk mồ côi", () => post("/api/lab/orphans"))}>Dọn chunk mồ côi</button>
          <button onClick={() => run("nén file pack", () => post("/api/lab/compact"))}>Nén file pack</button>
          <button disabled={!bucket} onClick={() => run("ghi 300 đối tượng 1 KB", () => post("/api/lab/bench", { bucket, count: 300, size: 1024 }))}>Ghi 300 đối tượng nhỏ</button>
        </div>
      </section>

      <section>
        <h3>Chi phí lưu trữ thật</h3>
        <table>
          <thead><tr><th>Cách lưu</th><th>Dữ liệu</th><th>Trên đĩa</th><th>Hệ số</th></tr></thead>
          <tbody>
            {over && Object.entries(over).map(([d, v]) => (
              <tr key={d}><td>{d === "ec4+2" ? "mã xóa 4+2" : "3 bản sao"}</td><td>{fmtBytes(v.logical)}</td><td>{fmtBytes(v.stored)}</td><td>{v.ratio ? `×${v.ratio}` : "–"}</td></tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className="log">
        <h3>Nhật ký</h3>
        {log.map((l, i) => <div key={i}>{l}</div>)}
      </section>
    </div>
  );
}
