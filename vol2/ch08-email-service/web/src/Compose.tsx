import { useState } from "react";
import { getToken, kb, post } from "./api";

export type Draft = { to: string; cc: string; subject: string; body: string; reply_to?: number };
type Up = { key: string; filename: string; size: number; content_type: string };

const split = (s: string) => s.split(/[,;\s]+/).map((x) => x.trim()).filter(Boolean);

export function Compose({ draft, onClose, onSent }: { draft: Draft; onClose: () => void; onSent: (m: string) => void }) {
  const [d, setD] = useState(draft);
  const [files, setFiles] = useState<Up[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  // The file goes up first, on its own request, and the message only refers
  // to it by key. A big attachment never sits inside the JSON of the send call.
  const attach = async (list: FileList | null) => {
    for (const f of Array.from(list ?? [])) {
      const res = await fetch(`/api/attachments?filename=${encodeURIComponent(f.name)}`, {
        method: "POST", body: f,
        headers: { authorization: `Bearer ${getToken()}`, "content-type": f.type || "application/octet-stream" },
      });
      const body = await res.json();
      if (!res.ok) { setErr(body.detail ?? "tải tệp lỗi"); return; }
      setFiles((x) => [...x, body]);
    }
  };

  const send = async () => {
    setBusy(true); setErr("");
    try {
      const r = await post<{ local: number; remote: number; unknown: number }>("/api/send", {
        to: split(d.to), cc: split(d.cc), subject: d.subject, body: d.body, reply_to: d.reply_to ?? null,
        attachments: files.map((f) => ({ key: f.key, filename: f.filename, content_type: f.content_type })),
      });
      onSent(`Đã gửi: ${r.local} người trong Ô Thư, ${r.remote} người bên ngoài đang xếp hàng gửi${r.unknown ? `, ${r.unknown} địa chỉ không có` : ""}`);
    } catch (e) { setErr((e as Error).message); setBusy(false); }
  };

  return (
    <div className="modal">
      <div className="box">
        <h3>{d.reply_to ? "Trả lời" : "Thư mới"}</h3>
        <input placeholder="Tới (cách nhau bằng dấu phẩy)" value={d.to} onChange={(e) => setD({ ...d, to: e.target.value })} />
        <input placeholder="Cc" value={d.cc} onChange={(e) => setD({ ...d, cc: e.target.value })} />
        <input placeholder="Tiêu đề" value={d.subject} onChange={(e) => setD({ ...d, subject: e.target.value })} />
        <textarea rows={8} value={d.body} onChange={(e) => setD({ ...d, body: e.target.value })} />
        <div className="files">
          <label className="link">Đính kèm<input type="file" multiple hidden onChange={(e) => attach(e.target.files)} /></label>
          {files.map((f) => <span key={f.key}>📎 {f.filename} ({kb(f.size)})</span>)}
        </div>
        <p className="hint">Thử gửi tới ban.be@xa.test (nhà cung cấp giả lập bên ngoài) hoặc minh@othu.test.</p>
        {err && <p className="err">{err}</p>}
        <div className="actions">
          <button className="primary" disabled={busy || !d.to.trim()} onClick={send}>Gửi</button>
          <button onClick={onClose}>Hủy</button>
        </div>
      </div>
    </div>
  );
}
