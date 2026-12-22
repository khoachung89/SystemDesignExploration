import { useCallback, useEffect, useRef, useState } from "react";
import { api, Change, compareChunking, device, downloadFile, FileRow, fmtBytes, login, logout, Progress, uploadFile, user } from "./api";
import { AVG, MAX, MIN } from "./chunker";

type Tab = "files" | "trash" | "lab" | "stats";

export default function App() {
  const [me, setMe] = useState(user());
  if (!me) return <Login onDone={() => setMe(user())} />;
  return <Main me={me} onLogout={() => { logout(); setMe(""); }} />;
}

function Login({ onDone }: { onDone: () => void }) {
  const [name, setName] = useState("an");
  const [err, setErr] = useState("");
  return (
    <div className="login">
      <div className="brand big">▣ Rương</div>
      <p>Kho file cá nhân, đồng bộ giữa trình duyệt và các máy chạy <code>ruong-sync</code>.</p>
      <form onSubmit={async (e) => { e.preventDefault(); try { await login(name); onDone(); } catch (x) { setErr((x as Error).message); } }}>
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="tên người dùng" autoFocus />
        <button>Vào</button>
      </form>
      {err && <div className="err">{err}</div>}
      <small>Bản demo: chỉ cần tên, không có mật khẩu.</small>
    </div>
  );
}

function Main({ me, onLogout }: { me: string; onLogout: () => void }) {
  const [tab, setTab] = useState<Tab>("files");
  const [files, setFiles] = useState<FileRow[]>([]);
  const [feed, setFeed] = useState<Change[]>([]);
  const [live, setLive] = useState(false);
  const [selected, setSelected] = useState<number | null>(null);
  const cursor = useRef(0);

  const reload = useCallback(async () => {
    const r = await api<{ files: FileRow[]; cursor: number }>(tab === "trash" ? "/api/files?trash=1" : "/api/files");
    setFiles(r.files);
    return r.cursor;
  }, [tab]);

  useEffect(() => { reload(); }, [reload]);

  // Long-poll the change feed; any change from any device refreshes the list.
  useEffect(() => {
    let stop = false;
    (async () => {
      cursor.current = (await api<{ cursor: number }>("/api/files")).cursor;
      while (!stop) {
        try {
          setLive(true);
          const r = await api<{ changes: Change[]; cursor: number }>(`/api/changes?cursor=${cursor.current}&wait=25`);
          cursor.current = r.cursor;
          if (r.changes.length && !stop) {
            setFeed((f) => [...r.changes.reverse(), ...f].slice(0, 30));
            reload();
          }
        } catch {
          setLive(false);
          await new Promise((res) => setTimeout(res, 3000));
        }
      }
    })();
    return () => { stop = true; };
  }, [reload]);

  return (
    <div className="shell">
      <header>
        <div className="brand">▣ Rương</div>
        <nav>
          {(["files", "trash", "lab", "stats"] as Tab[]).map((t) => (
            <button key={t} className={tab === t ? "on" : ""} onClick={() => { setTab(t); setSelected(null); }}>
              {{ files: "File của tôi", trash: "Thùng rác", lab: "Thử cắt chunk", stats: "Tiết kiệm dung lượng" }[t]}
            </button>
          ))}
        </nav>
        <div className="who">
          <span className={"dot " + (live ? "ok" : "off")} title={live ? "đang nghe thay đổi" : "mất kết nối"} />
          {me} · <small>{device()}</small> <button className="link" onClick={onLogout}>thoát</button>
        </div>
      </header>
      <main>
        {tab === "files" && <Files files={files} reload={reload} selected={selected} setSelected={setSelected} />}
        {tab === "trash" && <Trash files={files} reload={reload} />}
        {tab === "lab" && <Lab />}
        {tab === "stats" && <Stats />}
        {(tab === "files" || tab === "trash") && (
          <aside className="feed">
            <h3>Thay đổi mới</h3>
            {feed.length === 0 && <p className="muted">Mở trang này ở tab khác, hoặc chạy ruong-sync, rồi sửa một file để thấy thay đổi đến ngay.</p>}
            {feed.map((c) => (
              <div key={c.seq} className={"chg k-" + c.kind}>
                <b>{kindLabel[c.kind] ?? c.kind}</b> {c.path} <small>v{c.version}{c.device ? ` · ${c.device}` : ""}</small>
              </div>
            ))}
          </aside>
        )}
      </main>
    </div>
  );
}

const kindLabel: Record<string, string> = { put: "lưu", delete: "xoá", undelete: "khôi phục", move: "đổi tên", conflict: "xung đột" };

function Files({ files, reload, selected, setSelected }: { files: FileRow[]; reload: () => Promise<number>; selected: number | null; setSelected: (n: number | null) => void }) {
  const [folder, setFolder] = useState("/");
  const [progress, setProgress] = useState<Record<string, Progress>>({});
  const [drag, setDrag] = useState(false);
  const [err, setErr] = useState("");

  async function send(list: FileList | File[]) {
    setErr("");
    for (const f of Array.from(list)) {
      const path = (folder.endsWith("/") ? folder : folder + "/") + f.name;
      const existing = files.find((x) => x.path === path);
      try {
        await uploadFile(path, f, existing?.version ?? 0, (p) => setProgress((s) => ({ ...s, [path]: p })));
      } catch (e) {
        setErr(`${f.name}: ${(e as Error).message}`);
      }
    }
    reload();
  }

  const folders = [...new Set(files.map((f) => f.path.slice(0, f.path.lastIndexOf("/") + 1)))].sort();
  const sel = files.find((f) => f.id === selected);

  return (
    <section className="files">
      <div
        className={"drop" + (drag ? " over" : "")}
        onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => { e.preventDefault(); setDrag(false); send(e.dataTransfer.files); }}
      >
        <div>Kéo file vào đây, hoặc <label className="pick">chọn file<input type="file" multiple hidden onChange={(e) => e.target.files && send(e.target.files)} /></label></div>
        <div className="row">
          Lưu vào thư mục <input value={folder} onChange={(e) => setFolder(e.target.value || "/")} list="folders" />
          <datalist id="folders">{folders.map((f) => <option key={f} value={f} />)}</datalist>
        </div>
        <small className="muted">Trình duyệt tự cắt file thành chunk {fmtBytes(MIN)}–{fmtBytes(MAX)} (trung bình ~{fmtBytes(AVG)}), băm SHA-256 và chỉ gửi chunk máy chủ chưa có.</small>
      </div>
      {err && <div className="err">{err}</div>}
      {Object.entries(progress).map(([path, p]) => (
        <div key={path} className="prog">
          <div><b>{path}</b> · {p.phase}</div>
          <div className="bar"><i style={{ width: `${p.needBytes ? (100 * p.sentBytes) / p.needBytes : 100}%` }} /></div>
          <small>{p.chunks} chunk · thiếu {p.missing} · cần gửi {fmtBytes(p.needBytes)} / {fmtBytes(p.totalBytes)}
            {p.chunks > 0 && p.totalBytes > 0 && ` · đỡ được ${Math.round(100 - (100 * p.needBytes) / p.totalBytes)}%`}</small>
        </div>
      ))}
      <table>
        <thead><tr><th>Đường dẫn</th><th>Cỡ</th><th>Bản</th><th>Sửa lần cuối</th><th></th></tr></thead>
        <tbody>
          {files.map((f) => (
            <tr key={f.id} className={(f.id === selected ? "sel " : "") + (f.path.includes("(bản xung đột") ? "conflict" : "")} onClick={() => setSelected(f.id === selected ? null : f.id)}>
              <td>{f.path}</td>
              <td>{fmtBytes(f.size)}</td>
              <td>v{f.version}</td>
              <td><small>{new Date(f.updated_at).toLocaleString("vi-VN")}{f.updated_by ? ` · ${f.updated_by}` : ""}</small></td>
              <td className="acts" onClick={(e) => e.stopPropagation()}>
                <button onClick={() => downloadFile(f.id)}>Tải</button>
                <button onClick={async () => { const to = prompt("Đường dẫn mới", f.path); if (to && to !== f.path) { try { await api(`/api/files/${f.id}/move`, { method: "POST", body: JSON.stringify({ path: to }) }); } catch (e) { alert((e as Error).message); } reload(); } }}>Đổi tên</button>
                <button onClick={async () => { await api(`/api/files/${f.id}`, { method: "DELETE" }); reload(); }}>Xoá</button>
              </td>
            </tr>
          ))}
          {files.length === 0 && <tr><td colSpan={5} className="muted">Chưa có file nào.</td></tr>}
        </tbody>
      </table>
      {sel && <History file={sel} reload={reload} />}
    </section>
  );
}

function History({ file, reload }: { file: FileRow; reload: () => Promise<number> }) {
  const [h, setH] = useState<Array<{ version: number; size: number; blocks: number; device: string; created_at: string }>>([]);
  useEffect(() => { api(`/api/files/${file.id}`).then((r) => setH(r.history)); }, [file.id, file.version]);
  return (
    <div className="history">
      <h3>Lịch sử của {file.path}</h3>
      <p className="muted">Mỗi phiên bản chỉ là một danh sách chunk. Khôi phục = lưu lại danh sách cũ thành bản mới, không phải tải gì lên.</p>
      {h.map((v) => (
        <div key={v.version} className="ver">
          <b>v{v.version}</b> {fmtBytes(v.size)} · {v.blocks} chunk · <small>{new Date(v.created_at).toLocaleString("vi-VN")} {v.device}</small>
          <span>
            <button onClick={() => downloadFile(file.id, v.version)}>Tải bản này</button>
            {v.version !== file.version && <button onClick={async () => { await api(`/api/files/${file.id}/restore`, { method: "POST", body: JSON.stringify({ version: v.version }) }); reload(); }}>Khôi phục</button>}
          </span>
        </div>
      ))}
    </div>
  );
}

function Trash({ files, reload }: { files: FileRow[]; reload: () => Promise<number> }) {
  return (
    <section className="files">
      <p className="muted">File bị xoá nằm đây một thời gian (mặc định 30 ngày) rồi mới bị dọn hẳn. Chunk của nó chỉ bị xoá khi không còn phiên bản nào trỏ tới.</p>
      <table>
        <thead><tr><th>Đường dẫn</th><th>Cỡ</th><th>Xoá lúc</th><th></th></tr></thead>
        <tbody>
          {files.map((f) => (
            <tr key={f.id}>
              <td>{f.path}</td><td>{fmtBytes(f.size)}</td><td><small>{f.deleted_at && new Date(f.deleted_at).toLocaleString("vi-VN")}</small></td>
              <td className="acts"><button onClick={async () => { try { await api(`/api/files/${f.id}/undelete`, { method: "POST" }); } catch (e) { alert((e as Error).message); } reload(); }}>Lấy lại</button></td>
            </tr>
          ))}
          {files.length === 0 && <tr><td colSpan={4} className="muted">Thùng rác trống.</td></tr>}
        </tbody>
      </table>
    </section>
  );
}

function Lab() {
  const [sizeMb, setSizeMb] = useState(4);
  const [where, setWhere] = useState(0);
  const [edit, setEdit] = useState<"insert" | "replace" | "delete">("insert");
  const [res, setRes] = useState<Awaited<ReturnType<typeof compareChunking>> | null>(null);
  async function run() {
    const n = sizeMb * 1024 * 1024;
    const a = new Uint8Array(n);
    let x = 12345;
    for (let i = 0; i < n; i++) { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; a[i] = x & 255; }
    const at = Math.floor((n * where) / 100);
    const patch = new TextEncoder().encode("Rương!");
    let b: Uint8Array;
    if (edit === "insert") { b = new Uint8Array(n + patch.length); b.set(a.subarray(0, at)); b.set(patch, at); b.set(a.subarray(at), at + patch.length); }
    else if (edit === "replace") { b = Uint8Array.from(a); b.set(patch, Math.min(at, n - patch.length)); }
    else { b = new Uint8Array(n - 1000); b.set(a.subarray(0, at)); b.set(a.subarray(at + 1000), at); }
    setRes(await compareChunking(a, b));
  }
  return (
    <section className="lab">
      <h2>Vì sao cắt theo nội dung (CDC) thay vì khối cố định?</h2>
      <p>Tạo một file ngẫu nhiên, sửa một chỗ, rồi đếm xem bao nhiêu chunk phải gửi lại. Mọi thứ chạy trong trình duyệt, không gửi gì lên máy chủ.</p>
      <div className="row">
        Cỡ file <select value={sizeMb} onChange={(e) => setSizeMb(+e.target.value)}>{[1, 4, 16].map((m) => <option key={m} value={m}>{m} MB</option>)}</select>
        Kiểu sửa <select value={edit} onChange={(e) => setEdit(e.target.value as typeof edit)}><option value="insert">chèn 7 byte</option><option value="replace">ghi đè 7 byte</option><option value="delete">xoá 1000 byte</option></select>
        Vị trí <input type="range" min={0} max={99} value={where} onChange={(e) => setWhere(+e.target.value)} /> {where}%
        <button onClick={run}>Chạy</button>
      </div>
      {res && (
        <div className="cmp">
          {(["cdc", "fixed"] as const).map((k) => (
            <div key={k} className="card">
              <h3>{k === "cdc" ? "Cắt theo nội dung" : `Khối cố định ${fmtBytes(AVG)}`}</h3>
              <div className="big">{res[k].fresh} / {res[k].total}</div>
              <div>chunk phải gửi lại · {fmtBytes(res[k].freshBytes)}</div>
              <div className="strip">{res[k].sizes.slice(0, 80).map((s, i) => <i key={i} style={{ flexGrow: s }} />)}</div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

function Stats() {
  const [s, setS] = useState<any>(null);
  const [gc, setGc] = useState<any>(null);
  const load = () => api("/api/stats").then(setS);
  useEffect(() => { load(); }, []);
  if (!s) return <section>Đang tải…</section>;
  return (
    <section className="stats">
      <div className="cards">
        <Card label="Dữ liệu mọi phiên bản" value={fmtBytes(s.all_version_bytes)} note={`${s.versions} phiên bản của ${s.live_files} file`} />
        <Card label="Sau khi bỏ trùng" value={fmtBytes(s.unique_bytes)} note={`${s.referenced_blocks} chunk khác nhau · gấp ${s.dedup_ratio.toFixed(2)} lần`} />
        <Card label="Thực sự trên đĩa (gzip)" value={fmtBytes(s.stored_bytes)} note={`${s.stored_blocks} chunk · nén ${s.compression_ratio.toFixed(2)} lần`} />
        <Card label="Lần tải chunk bị bỏ qua" value={String(s.upload_dedup_puts)} note={`trên ${s.upload_puts + s.upload_dedup_puts} lần gửi`} />
      </div>
      <p className="muted">Chunk trên đĩa có thể nhiều hơn số chunk đang được dùng: chunk mồ côi chỉ bị dọn sau thời gian chờ, để không xoá nhầm chunk vừa tải lên mà file chưa kịp lưu.</p>
      <button onClick={async () => { setGc(await api("/api/admin/gc", { method: "POST" })); load(); }}>Chạy dọn rác ngay</button>
      {gc && <pre>{JSON.stringify(gc, null, 2)}</pre>}
    </section>
  );
}

function Card({ label, value, note }: { label: string; value: string; note: string }) {
  return <div className="card"><small>{label}</small><div className="big">{value}</div><small className="muted">{note}</small></div>;
}
