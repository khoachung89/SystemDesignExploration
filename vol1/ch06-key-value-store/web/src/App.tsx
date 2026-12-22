import { useCallback, useEffect, useState } from "react";
import { call, post, type AEReport, type Clock, type Event, type ReadResult, type Status, type WriteResult } from "./api";

type Result = { kind: "read"; status: number; body: ReadResult } | { kind: "write"; status: number; body: WriteResult };

export default function App() {
  const [names, setNames] = useState<string[]>([]);
  const [status, setStatus] = useState<Record<string, Status | null>>({});
  const [events, setEvents] = useState<Event[]>([]);
  const [err, setErr] = useState("");

  // Node names come from the membership list of whichever node answers first.
  useEffect(() => {
    fetch("/api/admin/status")
      .then((r) => r.json())
      .then((s: Status) => setNames(s.members.map((m) => m.name)))
      .catch(() => setErr("Không gọi được node nào. Cluster đã chạy chưa?"));
  }, []);

  const refresh = useCallback(async () => {
    const st: Record<string, Status | null> = {};
    const ev: Event[] = [];
    await Promise.all(
      names.map(async (n) => {
        try {
          st[n] = (await call<Status>(n, "/admin/status")).body;
          const e = await call<Event[]>(n, "/admin/events");
          for (const x of e.body) ev.push({ ...x, node: n });
        } catch {
          st[n] = null;
        }
      }),
    );
    ev.sort((a, b) => b.at.localeCompare(a.at));
    setStatus(st);
    setEvents(ev.slice(0, 60));
  }, [names]);

  useEffect(() => {
    if (!names.length) return;
    refresh();
    const t = setInterval(refresh, 1500);
    return () => clearInterval(t);
  }, [names, refresh]);

  return (
    <div className="page">
      <h1>Key-value store phân tán (kiểu Dynamo)</h1>
      <p className="lead">
        {names.length} node ngang hàng, không có leader. Mỗi key nằm trên N node theo vòng băm; đọc chờ R
        phản hồi, ghi chờ W xác nhận. Thử làm sập node, chia cắt mạng, rồi xem hệ thống tự sửa.
      </p>
      {err && <p className="no">{err}</p>}
      <Cluster names={names} status={status} onChange={refresh} />
      <div className="two">
        <Client names={names} quorum={Object.values(status).find(Boolean)?.quorum} onDone={refresh} />
        <Events events={events} />
      </div>
    </div>
  );
}

function Cluster({ names, status, onChange }: { names: string[]; status: Record<string, Status | null>; onChange: () => void }) {
  const [ae, setAe] = useState<{ node: string; reports: AEReport[] } | null>(null);

  const act = async (node: string, path: string, body: unknown = {}) => {
    const r = await call<unknown>(node, path, post(body));
    onChange();
    return r;
  };
  // Isolating a node blocks traffic both ways between it and every other node.
  const isolate = async (node: string, on: boolean) => {
    const others = names.filter((n) => n !== node);
    await Promise.all([
      call(node, "/admin/block", post({ peers: others, blocked: on })),
      ...others.map((o) => call(o, "/admin/block", post({ peers: [node], blocked: on }))),
    ]);
    onChange();
  };
  const antiEntropy = async (node: string) => {
    const r = await act(node, "/admin/anti-entropy");
    setAe({ node, reports: r.body as AEReport[] });
  };

  return (
    <div className="card">
      <h2>Cluster</h2>
      <div className="nodes">
        {names.map((n) => {
          const s = status[n];
          const cut = !!s && s.blocked.length > 0;
          const hints = s ? Object.entries(s.hints).reduce((a, [, c]) => a + c, 0) : 0;
          return (
            <div key={n} className={`node ${!s || s.down ? "down" : cut ? "cut" : ""}`}>
              <h3>
                {n}
                {!s ? <span className="pill no">không phản hồi</span>
                  : s.down ? <span className="pill no">đã sập</span>
                  : cut ? <span className="pill warn">bị cô lập</span>
                  : <span className="pill">chạy</span>}
              </h3>
              {s && (
                <>
                  <div className="row"><span className="muted">Key đang giữ</span><b>{s.keys}</b></div>
                  <div className="row">
                    <span className="muted">Thấy node sống</span>
                    <span title={s.members.map((m) => `${m.name}: ${m.alive ? "sống" : "chết"} (${m.age_ms} ms)`).join("\n")}>
                      {s.members.filter((m) => m.alive).length}/{s.members.length}
                    </span>
                  </div>
                  <div className="row"><span className="muted">Hint giữ hộ</span><span className={hints ? "warn" : ""}>{hints}</span></div>
                  <div className="row"><span className="muted">Memtable / SSTable</span><span>{s.storage.memtable_keys} / {s.storage.sstables}</span></div>
                  <div className="row"><span className="muted">Bloom bỏ qua</span><span>{s.storage.bloom_skips}</span></div>
                  <div className="btns">
                    <button onClick={() => act(n, "/admin/down", { down: !s.down })}>{s.down ? "Bật lại" : "Làm sập"}</button>
                    <button onClick={() => isolate(n, !cut)} disabled={s.down}>{cut ? "Nối lại mạng" : "Cô lập"}</button>
                    <button onClick={() => antiEntropy(n)} disabled={s.down}>Anti-entropy</button>
                    <button onClick={() => act(n, "/admin/flush")}>Flush</button>
                    <button onClick={() => act(n, "/admin/compact")}>Compact</button>
                    <button onClick={() => confirm(`Xoá sạch dữ liệu của ${n}?`) && act(n, "/admin/wipe")}>Xoá dữ liệu</button>
                  </div>
                </>
              )}
            </div>
          );
        })}
      </div>
      {ae && (
        <div style={{ marginTop: 12 }}>
          <h3>Anti-entropy từ {ae.node}</h3>
          <table>
            <thead><tr><th>Với</th><th>Gốc Merkle</th><th>Hash đã so</th><th>Bucket lệch</th><th>Kéo về</th><th>Đẩy đi</th></tr></thead>
            <tbody>
              {ae.reports.map((r) => (
                <tr key={r.peer}>
                  <td>{r.peer}</td>
                  <td>{r.error ? <span className="no">{r.error}</span> : r.same_root ? <span className="ok">giống</span> : <span className="warn">khác</span>}</td>
                  <td>{r.hashes_compared}</td><td>{r.buckets?.length ?? 0} / 64</td><td>{r.pulled}</td><td>{r.pushed}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function Client({ names, quorum, onDone }: { names: string[]; quorum?: { n: number; r: number; w: number }; onDone: () => void }) {
  const [coord, setCoord] = useState("");
  const [key, setKey] = useState("cart:alice");
  const [value, setValue] = useState("táo");
  const [ctx, setCtx] = useState<Clock>({});
  const [r, setR] = useState(2);
  const [w, setW] = useState(2);
  const [res, setRes] = useState<Result | null>(null);
  const node = coord || names[0];
  const n = quorum?.n ?? 3;

  const get = async () => {
    const x = await call<ReadResult>(node, `/kv/${encodeURIComponent(key)}?r=${r}`);
    setRes({ kind: "read", ...x });
    if (x.body.context) setCtx(x.body.context);
    const live = (x.body.siblings ?? []).filter((s) => !s.deleted);
    if (live.length === 1) setValue(live[0].value);
    onDone();
  };
  const put = async (deleted: boolean) => {
    const x = await call<WriteResult>(node, `/kv/${encodeURIComponent(key)}?w=${w}`, {
      method: deleted ? "DELETE" : "PUT", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ value, context: ctx }),
    });
    setRes({ kind: "write", ...x });
    if (x.body.clock) setCtx(x.body.clock);
    onDone();
  };
  // Resolving siblings: the app merges the values its own way (here: union of
  // comma-separated items) and writes back with the merged context.
  const resolve = (sibs: { value: string }[]) => {
    const items = new Set(sibs.flatMap((s) => s.value.split(",").map((v) => v.trim()).filter(Boolean)));
    setValue([...items].join(","));
  };

  return (
    <div className="card">
      <h2>Client</h2>
      <div className="controls">
        <label>Gửi tới (coordinator)
          <select value={node} onChange={(e) => setCoord(e.target.value)}>
            {names.map((x) => <option key={x}>{x}</option>)}
          </select>
        </label>
        <label>Key <input value={key} onChange={(e) => { setKey(e.target.value); setCtx({}); }} /></label>
      </div>
      <div className="controls" style={{ marginTop: 8 }}>
        <label>Giá trị <input value={value} onChange={(e) => setValue(e.target.value)} style={{ width: 240 }} /></label>
      </div>
      <div className="controls" style={{ marginTop: 8 }}>
        <label>R <input type="number" min={1} max={n} value={r} onChange={(e) => setR(+e.target.value)} style={{ width: 60 }} /></label>
        <label>W <input type="number" min={1} max={n} value={w} onChange={(e) => setW(+e.target.value)} style={{ width: 60 }} /></label>
        <span className={r + w > n ? "ok small" : "warn small"}>
          N={n}, R+W={r + w} {r + w > n ? "> N: đọc luôn gặp ít nhất một bản mới nhất" : "≤ N: có thể đọc phải bản cũ"}
        </span>
      </div>
      <div className="controls" style={{ marginTop: 10 }}>
        <button className="primary" onClick={get}>GET</button>
        <button onClick={() => put(false)}>PUT</button>
        <button onClick={() => put(true)}>DELETE</button>
        <span className="small muted">context gửi kèm: <code>{JSON.stringify(ctx)}</code></span>
        <button onClick={() => setCtx({})} className="small">bỏ context</button>
      </div>
      {res && <ResultView res={res} onResolve={resolve} />}
    </div>
  );
}

function ResultView({ res, onResolve }: { res: Result; onResolve: (s: { value: string }[]) => void }) {
  const b = res.body;
  if ("error" in b && b.error && !b.replicas) return <p className="no">{b.error}</p>;
  const need = res.kind === "read" ? (b as ReadResult).r : (b as WriteResult).w;
  const got = b.replicas?.filter((x) => x.ok).length ?? 0;
  const sibs = res.kind === "read" ? ((b as ReadResult).siblings ?? []) : [];
  return (
    <div style={{ marginTop: 12 }}>
      <p className="small">
        HTTP {res.status} · coordinator <b>{b.coordinator}</b> · cần {need}, được {got}{" "}
        {b.ok ? <span className="ok">đủ quorum</span> : <span className="no">thiếu quorum</span>}
        {res.kind === "write" && <> · clock mới <code>{JSON.stringify((b as WriteResult).clock)}</code></>}
      </p>
      <div className="small muted">N node phụ trách: {b.intended?.join(", ")}</div>
      <div className="vis">
        {b.replicas?.map((x) => (
          <span key={x.node} className={x.hint_for ? "hint" : x.ok ? "ack" : "fail"} title={x.error ?? ""}>
            {x.node}{x.hint_for ? ` (giữ hộ ${x.hint_for})` : ""} {x.ok ? `✓ ${x.ms} ms` : "✗"}
          </span>
        ))}
      </div>
      {res.kind === "read" && (
        sibs.length === 0 ? <p className="muted">Không có key này.</p> : (
          <>
            {sibs.map((s, i) => (
              <div key={i} className={`sib ${sibs.length > 1 ? "many" : ""}`}>
                {s.deleted ? <i className="muted">(đã xoá)</i> : <b>{s.value}</b>} <code className="muted">[{s.clock_text}]</code>
              </div>
            ))}
            {sibs.length > 1 && (
              <p className="small">
                <b className="warn">{sibs.length} phiên bản song song</b>: không cái nào "mới hơn" cái nào theo vector clock.{" "}
                <button onClick={() => onResolve(sibs.filter((s) => !s.deleted))}>Gộp giá trị</button> rồi PUT để ghi đè cả hai
                (context đã gộp sẵn).
              </p>
            )}
          </>
        )
      )}
    </div>
  );
}

const KIND: Record<string, string> = {
  "read-repair": "đọc-sửa", handoff: "trả hint", "anti-entropy": "anti-entropy", gossip: "gossip", admin: "thao tác", hint: "giữ hộ",
};

function Events({ events }: { events: Event[] }) {
  return (
    <div className="card">
      <h2>Nhật ký tự sửa lỗi</h2>
      <p className="small muted">Read repair, hinted handoff, anti-entropy và phát hiện node chết qua gossip, gộp từ mọi node.</p>
      <div className="events">
        {events.length === 0 && <div className="muted">Chưa có sự kiện.</div>}
        {events.map((e, i) => (
          <div key={i}>
            <span className="tag">{new Date(e.at).toLocaleTimeString()} · {e.node}</span>{" "}
            <b>{KIND[e.kind] ?? e.kind}</b>: {e.text}
          </div>
        ))}
      </div>
    </div>
  );
}
