import { useEffect, useRef, useState } from "react";
import { api, type Bucket, fmtBytes, keyPath, type Listing, openObject, upload, type Version } from "./api";

type Props = { bucket: Bucket; onChange: () => void; onToggleVersioning: () => void };

export default function Browser({ bucket, onChange, onToggleVersioning }: Props) {
  const [prefix, setPrefix] = useState("");
  const [pages, setPages] = useState<string[]>([""]); // "after" cursor of each page seen
  const [list, setList] = useState<Listing | null>(null);
  const [busy, setBusy] = useState<{ name: string; done: number; total: number } | null>(null);
  const [versions, setVersions] = useState<{ key: string; items: Version[] } | null>(null);
  const [err, setErr] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);
  const base = `/api/buckets/${encodeURIComponent(bucket.name)}`;

  const load = (after = pages[pages.length - 1]) =>
    api<Listing>(`${base}/objects?prefix=${encodeURIComponent(prefix)}&delimiter=/&limit=50&after=${encodeURIComponent(after)}`)
      .then(setList).catch((e) => setErr(e.message));
  useEffect(() => { setPages([""]); setVersions(null); load(""); }, [bucket.name, prefix]);

  async function onFiles(files: FileList | null) {
    if (!files) return;
    try {
      for (const f of Array.from(files)) {
        setBusy({ name: f.name, done: 0, total: f.size });
        await upload(bucket.name, prefix + f.name, f, (done) => setBusy({ name: f.name, done, total: f.size }));
      }
    } catch (e) { setErr((e as Error).message); }
    setBusy(null); load(); onChange();
  }

  async function remove(key: string, versionId?: string) {
    await api(`${base}/objects/${keyPath(key)}${versionId ? `?versionId=${encodeURIComponent(versionId)}` : ""}`, { method: "DELETE" });
    load(); onChange();
    if (versions?.key === key) showVersions(key);
  }

  async function showVersions(key: string) {
    setVersions({ key, items: await api<Version[]>(`${base}/versions/${keyPath(key)}`) });
  }

  async function openVersion(key: string, v: Version) {
    // A specific version is read with the key; the browser gets it as a blob.
    const res = await fetch(`${base}/objects/${keyPath(key)}?versionId=${encodeURIComponent(v.version_id)}`, { headers: { "x-access-key": "hamchua-demo" } });
    window.open(URL.createObjectURL(await res.blob()), "_blank");
  }

  const crumbs = prefix.split("/").filter(Boolean);
  return (
    <section className="browser"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => { e.preventDefault(); onFiles(e.dataTransfer.files); }}>
      <div className="bar">
        <span className="crumbs">
          <button className="link" onClick={() => setPrefix("")}>{bucket.name}</button>
          {crumbs.map((c, i) => (
            <span key={i}> / <button className="link" onClick={() => setPrefix(crumbs.slice(0, i + 1).join("/") + "/")}>{c}</button></span>
          ))}
        </span>
        <label className="ver"><input type="checkbox" checked={bucket.versioning} onChange={onToggleVersioning} /> giữ phiên bản</label>
        <button onClick={() => { const n = prompt("Tên thư mục"); if (n) setPrefix(prefix + n.replace(/\//g, "") + "/"); }}>Thư mục mới</button>
        <button className="primary" onClick={() => fileRef.current?.click()}>Tải lên</button>
        <input ref={fileRef} type="file" multiple hidden onChange={(e) => onFiles(e.target.files)} />
      </div>
      {busy && (
        <div className="progress">
          <span>{busy.name}: {fmtBytes(busy.done)} / {fmtBytes(busy.total)}</span>
          <div><i style={{ width: `${busy.total ? (100 * busy.done) / busy.total : 100}%` }} /></div>
        </div>
      )}
      {err && <div className="err" onClick={() => setErr("")}>{err}</div>}
      <table>
        <thead><tr><th>Tên</th><th>Cỡ</th><th>Kiểu</th><th>Lúc</th><th /></tr></thead>
        <tbody>
          {list?.common_prefixes.map((p) => (
            <tr key={p} className="folder" onClick={() => setPrefix(p)}>
              <td>📁 {p.slice(prefix.length)}</td><td /><td /><td /><td />
            </tr>
          ))}
          {list?.objects.map((o) => (
            <tr key={o.key}>
              <td><button className="link" onClick={() => openObject(bucket.name, o.key)}>{o.key.slice(prefix.length)}</button></td>
              <td>{fmtBytes(o.size)}</td>
              <td>{o.content_type}</td>
              <td>{new Date(o.created_at).toLocaleString("vi-VN")}</td>
              <td className="acts">
                {bucket.versioning && <button onClick={() => showVersions(o.key)}>Phiên bản</button>}
                <button onClick={() => remove(o.key)}>Xóa</button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {list && !list.objects.length && !list.common_prefixes.length && <div className="empty">Trống. Kéo thả file vào đây để tải lên.</div>}
      <div className="pager">
        {pages.length > 1 && <button onClick={() => { const p = pages.slice(0, -1); setPages(p); load(p[p.length - 1]); }}>← Trang trước</button>}
        {list?.next_after && <button onClick={() => { setPages([...pages, list.next_after!]); load(list.next_after!); }}>Trang sau →</button>}
      </div>
      {versions && (
        <div className="versions">
          <h4>Phiên bản của {versions.key} <button className="link" onClick={() => setVersions(null)}>đóng</button></h4>
          {versions.items.map((v) => (
            <div key={v.version_id} className={v.is_latest ? "latest" : ""}>
              <code>{v.version_id}</code>
              {v.delete_marker ? <em>dấu xóa</em> : <span>{fmtBytes(v.size)}</span>}
              <span>{new Date(v.created_at).toLocaleString("vi-VN")}</span>
              {v.is_latest && <b>mới nhất</b>}
              {!v.delete_marker && <button className="link" onClick={() => openVersion(versions.key, v)}>mở</button>}
              <button className="link" onClick={() => remove(versions.key, v.version_id)}>xóa hẳn</button>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
