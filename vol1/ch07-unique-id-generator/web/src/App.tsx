import { useCallback, useEffect, useState } from "react";

const STRATEGIES = [
  { id: "snowflake", name: "Snowflake", note: "64 bit: thời gian + máy + số thứ tự", sorted: "theo thời gian (gần đúng giữa các máy)", db: "chỉ để thuê worker ID", size: "8 byte" },
  { id: "uuid4", name: "UUID v4", note: "122 bit ngẫu nhiên", sorted: "không", db: "không", size: "16 byte" },
  { id: "uuid7", name: "UUID v7", note: "48 bit thời gian + ngẫu nhiên", sorted: "theo thời gian (ms)", db: "không", size: "16 byte" },
  { id: "ticket", name: "Ticket server", note: "1 sequence trong Postgres cho mọi ID", sorted: "tăng chặt", db: "mỗi ID một lần", size: "8 byte" },
  { id: "ticket_pair", name: "2 ticket server", note: "số lẻ ở máy A, số chẵn ở máy B", sorted: "không chặt giữa 2 máy", db: "mỗi ID một lần", size: "8 byte" },
  { id: "segment", name: "Cấp theo đoạn", note: "mỗi bản thuê 1.000 số một lần", sorted: "chỉ trong một bản", db: "mỗi 1.000 ID một lần", size: "8 byte" },
] as const;

type Lease = { worker_id: number; holder: string; expires_in_ms: number; skew_ms: number };
type Bench = { per_second: number; us_per_id: number; db_calls: number; made: number; node: string; error?: string };
type Parts = { id: string; binary: string; timestamp_ms: number; time_utc_ms: number; datacenter: number; worker: number; sequence: number };

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const r = await fetch(path, init);
  const body = await r.json().catch(() => ({ error: `HTTP ${r.status}` }));
  if (!r.ok) throw new Error(body.error ?? `HTTP ${r.status}`);
  return body as T;
}

export default function App() {
  const [decodeId, setDecodeId] = useState("");
  return (
    <div className="page">
      <h1>Sinh ID duy nhất trong hệ phân tán</h1>
      <p className="lead">
        3 bản <code>idgen</code> sau một load balancer, cùng một Postgres. So 6 cách sinh ID: có trùng không, có sắp xếp được
        không, nhanh cỡ nào, và chuyện gì xảy ra khi đồng hồ chạy lùi.
      </p>
      <Replicas />
      <Strategies onPick={setDecodeId} />
      <div className="two">
        <Decoder id={decodeId} setId={setDecodeId} />
        <Uniqueness />
      </div>
    </div>
  );
}

function Replicas() {
  const [leases, setLeases] = useState<Lease[]>([]);
  const [err, setErr] = useState("");
  const load = useCallback(() => {
    api<{ leases: Lease[] }>("/api/workers").then((d) => { setLeases(d.leases); setErr(""); }).catch((e) => setErr(String(e.message)));
  }, []);
  useEffect(() => { load(); const t = setInterval(load, 1500); return () => clearInterval(t); }, [load]);
  const skew = (node: string, skew_ms: number) =>
    api("/api/clock", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ node, skew_ms }) }).then(load);

  return (
    <div className="card">
      <h2>Các bản idgen và worker ID đang thuê</h2>
      <p className="small muted">
        Mỗi bản thuê một worker ID (0–31) trong Postgres, gia hạn mỗi 2 giây, hết hạn sau 10 giây. Không còn hợp đồng thuê thì bản đó
        ngừng phát Snowflake ID, vì hai bản cùng worker ID sẽ sinh trùng.
      </p>
      {err && <p className="no">{err}</p>}
      <table>
        <thead><tr><th>Bản</th><th>Worker ID</th><th>Hết hạn sau</th><th>Đồng hồ lệch</th><th>Giả lập đồng hồ chạy lùi</th></tr></thead>
        <tbody>
          {leases.map((l) => (
            <tr key={l.holder}>
              <td>{l.holder}</td>
              <td><b>{l.worker_id}</b></td>
              <td className={l.expires_in_ms < 0 ? "no" : ""}>{l.expires_in_ms < 0 ? "đã hết hạn" : `${(l.expires_in_ms / 1000).toFixed(1)} s`}</td>
              <td className={l.skew_ms ? "warn" : ""}>{l.skew_ms} ms</td>
              <td>
                <div className="controls">
                  <button onClick={() => skew(l.holder, -3)}>lùi 3 ms</button>
                  <button onClick={() => skew(l.holder, -60_000)}>lùi 60 s</button>
                  <button onClick={() => skew(l.holder, 0)}>về đúng giờ</button>
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Strategies({ onPick }: { onPick: (id: string) => void }) {
  const [samples, setSamples] = useState<Record<string, { ids: string[]; node: string } | string>>({});
  const [bench, setBench] = useState<Record<string, Bench | string>>({});

  const sample = async (s: string) => {
    try {
      const d = await api<{ ids: string[]; node: string }>(`/api/next?strategy=${s}&count=4`);
      setSamples((x) => ({ ...x, [s]: d }));
    } catch (e) {
      setSamples((x) => ({ ...x, [s]: (e as Error).message }));
    }
  };
  const runBench = async (s: string) => {
    setBench((x) => ({ ...x, [s]: "đang đo…" }));
    const count = s.startsWith("ticket") ? 3000 : 50000;
    try {
      const d = await api<Bench>(`/api/bench?strategy=${s}&count=${count}`, { method: "POST" });
      setBench((x) => ({ ...x, [s]: d }));
    } catch (e) {
      setBench((x) => ({ ...x, [s]: (e as Error).message }));
    }
  };

  return (
    <div className="card">
      <h2>6 cách sinh ID</h2>
      <table>
        <thead>
          <tr><th>Cách</th><th>Ý tưởng</th><th>Kích thước</th><th>Sắp xếp được?</th><th>Gọi DB</th><th>Ví dụ</th><th>Tốc độ trong 1 bản</th></tr>
        </thead>
        <tbody>
          {STRATEGIES.map((s) => {
            const smp = samples[s.id];
            const b = bench[s.id];
            return (
              <tr key={s.id}>
                <td><b>{s.name}</b></td>
                <td className="small">{s.note}</td>
                <td className="small">{s.size}</td>
                <td className="small">{s.sorted}</td>
                <td className="small">{s.db}</td>
                <td className="ids">
                  <button onClick={() => sample(s.id)}>Sinh 4</button>
                  {typeof smp === "string" ? <div className="no small">{smp}</div> : smp && (
                    <>
                      {smp.ids.map((id) => (
                        <code key={id} title={s.id === "snowflake" ? "Bấm để giải mã" : id}
                          style={{ cursor: s.id === "snowflake" ? "pointer" : "default" }}
                          onClick={() => s.id === "snowflake" && onPick(id)}>{id}</code>
                      ))}
                      <div className="small muted">từ {smp.node}</div>
                    </>
                  )}
                </td>
                <td>
                  <button onClick={() => runBench(s.id)}>Đo</button>
                  {typeof b === "string" ? <div className="small muted">{b}</div> : b && (
                    <div className="small">
                      <b>{Math.round(b.per_second).toLocaleString()}</b> ID/s<br />
                      {b.us_per_id.toFixed(2)} µs/ID · {b.db_calls.toLocaleString()} lần gọi DB
                      {b.error && <div className="no">{b.error}</div>}
                    </div>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="small muted">Đo bên trong một bản, sinh từng ID một. Số thật phụ thuộc máy; điều đáng xem là chênh lệch giữa các cách.</p>
    </div>
  );
}

const SECTIONS = [
  { key: "sign", cls: "b-sign", label: "bit dấu (luôn 0)", len: 1 },
  { key: "ts", cls: "b-ts", label: "41 bit: ms từ mốc 2026-01-01", len: 41 },
  { key: "dc", cls: "b-dc", label: "5 bit: datacenter", len: 5 },
  { key: "worker", cls: "b-worker", label: "5 bit: worker", len: 5 },
  { key: "seq", cls: "b-seq", label: "12 bit: số thứ tự trong 1 ms", len: 12 },
];

function Decoder({ id, setId }: { id: string; setId: (s: string) => void }) {
  const [parts, setParts] = useState<Parts | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    if (!id) return;
    api<{ parts: Parts }>(`/api/decode/${id}`).then((d) => { setParts(d.parts); setErr(""); }).catch((e) => setErr(e.message));
  }, [id]);
  const fresh = () => api<{ ids: string[] }>("/api/next?strategy=snowflake").then((d) => setId(d.ids[0])).catch((e) => setErr(e.message));

  let pos = 0;
  return (
    <div className="card">
      <h2>Giải mã một Snowflake ID</h2>
      <div className="controls">
        <input value={id} onChange={(e) => setId(e.target.value.trim())} placeholder="dán một ID" style={{ width: 240 }} />
        <button className="primary" onClick={fresh}>Lấy ID mới</button>
      </div>
      {err && <p className="no">{err}</p>}
      {parts && (
        <>
          <div className="bits">
            {SECTIONS.flatMap((s) => {
              const chunk = parts.binary.slice(pos, pos + s.len).split("");
              pos += s.len;
              return chunk.map((b, i) => <span key={`${s.key}${i}`} className={s.cls}>{b}</span>);
            })}
          </div>
          <div className="legend">{SECTIONS.map((s) => <span key={s.key}><i className={s.cls} />{s.label}</span>)}</div>
          <div className="fields">
            <div>Thời điểm<b>{new Date(parts.time_utc_ms).toLocaleTimeString()}</b><span className="small muted">{new Date(parts.time_utc_ms).toLocaleDateString()}</span></div>
            <div>ms từ mốc<b>{parts.timestamp_ms.toLocaleString()}</b></div>
            <div>Datacenter<b>{parts.datacenter}</b></div>
            <div>Worker<b>{parts.worker}</b></div>
            <div>Số thứ tự<b>{parts.sequence}</b></div>
          </div>
        </>
      )}
    </div>
  );
}

type Report = { total: number; unique: number; replicas: Record<string, number>; errors: number; sortedPerReplica: boolean; ms: number };

function Uniqueness() {
  const [strategy, setStrategy] = useState("snowflake");
  const [rep, setRep] = useState<Report | null>(null);
  const [busy, setBusy] = useState(false);

  // 30 batches of 1000 IDs in parallel through the load balancer, so all replicas answer at once.
  const run = async () => {
    setBusy(true);
    const t0 = performance.now();
    const res = await Promise.all(
      Array.from({ length: 30 }, () => fetch(`/api/next?strategy=${strategy}&count=1000`).then((r) => r.json()).catch(() => ({ error: "network" }))),
    );
    const all = new Set<string>();
    const replicas: Record<string, number> = {};
    const perReplica: Record<string, string[][]> = {};
    let total = 0, errors = 0;
    for (const r of res) {
      if (r.error || !r.ids) { errors++; continue; }
      total += r.ids.length;
      r.ids.forEach((x: string) => all.add(x));
      replicas[r.node] = (replicas[r.node] ?? 0) + r.ids.length;
      (perReplica[r.node] ??= []).push(r.ids);
    }
    const numeric = !strategy.startsWith("uuid");
    const sortedPerReplica = Object.values(perReplica).every((batches) =>
      batches.every((ids) => ids.every((x, i) => i === 0 || (numeric ? BigInt(x) > BigInt(ids[i - 1]) : x > ids[i - 1]))),
    );
    setRep({ total, unique: all.size, replicas, errors, sortedPerReplica, ms: performance.now() - t0 });
    setBusy(false);
  };

  return (
    <div className="card">
      <h2>Thử trùng: 30.000 ID cùng lúc</h2>
      <div className="controls">
        <select value={strategy} onChange={(e) => setStrategy(e.target.value)}>
          {STRATEGIES.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
        <button className="primary" onClick={run} disabled={busy}>{busy ? "đang chạy…" : "Chạy"}</button>
      </div>
      {rep && (
        <div style={{ marginTop: 10 }}>
          <p>
            {rep.total.toLocaleString()} ID, <b className={rep.unique === rep.total ? "ok" : "no"}>{rep.unique.toLocaleString()} khác nhau</b>
            {rep.unique !== rep.total && <> · <b className="no">{(rep.total - rep.unique).toLocaleString()} bị trùng</b></>}
            {rep.errors > 0 && <span className="no"> · {rep.errors} lô lỗi</span>} · {Math.round(rep.ms)} ms
          </p>
          <p className="small">Trong mỗi lô, ID tăng dần: {rep.sortedPerReplica ? <span className="ok">có</span> : <span className="warn">không</span>}</p>
          <p className="small muted">Phân bố: {Object.entries(rep.replicas).map(([n, c]) => `${n}: ${c.toLocaleString()}`).join(" · ")}</p>
        </div>
      )}
    </div>
  );
}
