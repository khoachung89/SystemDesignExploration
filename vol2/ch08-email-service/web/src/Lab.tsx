import { useEffect, useState } from "react";
import { api, getToken, kb, post } from "./api";

type Storage = {
  blobs: { files: number; stored_bytes: number; bytes_if_copied: number; references: number; saved_pct: number };
  partitions: { name: string; messages: number; users: number }[];
  inbound_stream: { length: number; pending: number };
};
type Out = { counts: Record<string, number>; rows: { id: number; from: string; rcpt: string; status: string; attempts: number; code: number | null; text: string | null; next_at: string }[] };
type Xa = { mode: string; refused: number; messages: { at: string; from: string; rcpts: string[]; size: number }[] };

export function Lab({ me }: { me: string }) {
  const [st, setSt] = useState<Storage | null>(null);
  const [out, setOut] = useState<Out | null>(null);
  const [xa, setXa] = useState<Xa | null>(null);
  const [log, setLog] = useState<string[]>([]);
  const note = (s: string) => setLog((l) => [`${new Date().toLocaleTimeString("vi-VN")} ${s}`, ...l].slice(0, 12));

  const load = async () => {
    const [a, b, c] = await Promise.all([
      api<Storage>("/api/lab/storage"), api<Out>("/api/lab/outbound"), api<Xa>("/api/lab/xa"),
    ]);
    setSt(a); setOut(b); setXa(c);
  };
  useEffect(() => { load(); const t = setInterval(load, 2000); return () => clearInterval(t); }, []);

  const run = async (label: string, f: () => Promise<unknown>) => {
    try { note(`${label}: ${JSON.stringify(await f())}`); } catch (e) { note(`${label}: lỗi ${(e as Error).message}`); }
    load();
  };

  const blast = async () => {
    // A 1.5 MB attachment, sent once to 200 people, to see the dedup.
    const bytes = new Uint8Array(1_500_000);
    for (let i = 0; i < bytes.length; i += 65536) crypto.getRandomValues(bytes.subarray(i, i + 65536));
    const res = await fetch(`/api/attachments?filename=bao-cao-quy.pdf`, {
      method: "POST", body: bytes,
      headers: { authorization: `Bearer ${getToken()}`, "content-type": "application/pdf" },
    });
    const up = await res.json();
    return post("/api/lab/blast", { attachment_key: up.key });
  };

  return (
    <div className="lab">
      <section>
        <h3>1. Thư từ bên ngoài vào (SMTP)</h3>
        <p>Nhà cung cấp giả lập <code>xa.test</code> nói chuyện SMTP với cửa vào của Ô Thư.</p>
        <button onClick={() => run("thư thường", () => post("/api/lab/external-send", { to: me }))}>Gửi 1 thư thường tới tôi</button>
        <button onClick={() => run("thư rác", () => post("/api/lab/external-send", { to: me, spammy: true }))}>Gửi 1 thư giống thư rác</button>
        <button onClick={() => run("người không có", () => post("/api/lab/external-send", { to: "khongai@othu.test" }))}>Gửi tới người không tồn tại</button>
        <button onClick={() => run("dồn 300 thư", () => post("/api/lab/flood-inbound?n=300"))}>Dồn 300 thư cùng lúc</button>
        {st && <p>Hàng đợi thư vào: {st.inbound_stream.length} mục trong stream, {st.inbound_stream.pending} mục đang xử lý dở.</p>}
      </section>
      <section>
        <h3>2. Thư đi ra ngoài: thử lại và trả thư</h3>
        <p>Chế độ của xa.test: <b>{xa?.mode}</b> · đã từ chối {xa?.refused ?? 0} lần · đã nhận {xa?.messages.length ?? 0} thư</p>
        {["accept", "tempfail", "permfail"].map((m) => (
          <button key={m} className={xa?.mode === m ? "on" : ""} onClick={() => run(`chế độ ${m}`, () => post("/api/lab/xa-mode", { mode: m }))}>{m}</button>
        ))}
        <button onClick={() => run("thử lại ngay", () => post("/api/lab/outbound/retry-now"))}>Thử lại ngay các thư đang hoãn</button>
        {out && (
          <>
            <p>{Object.entries(out.counts).map(([k, v]) => `${k}: ${v}`).join(" · ") || "Chưa gửi thư nào ra ngoài."}</p>
            <table>
              <thead><tr><th>#</th><th>Tới</th><th>Trạng thái</th><th>Lần</th><th>Mã</th><th>Lý do</th></tr></thead>
              <tbody>{out.rows.slice(0, 10).map((r) => (
                <tr key={r.id} className={r.status}><td>{r.id}</td><td>{r.rcpt}</td><td>{r.status}</td><td>{r.attempts}</td><td>{r.code ?? ""}</td><td>{r.text ?? ""}</td></tr>
              ))}</tbody>
            </table>
          </>
        )}
      </section>
      <section>
        <h3>3. Lưu tệp một lần, dùng cho nhiều người</h3>
        <button onClick={() => run("gửi toàn công ty", blast)}>Lan gửi 1 tệp 1,5 MB cho 200 nhân viên</button>
        {st && (
          <p>{st.blobs.files} tệp trên đĩa, {kb(st.blobs.stored_bytes)}; nếu mỗi người giữ một bản sẽ là {kb(st.blobs.bytes_if_copied)}
            ({st.blobs.references} lượt tham chiếu). Tiết kiệm <b>{st.blobs.saved_pct}%</b>.</p>
        )}
      </section>
      <section>
        <h3>4. Chia bảng theo người dùng</h3>
        {st && (
          <table>
            <thead><tr><th>Phân vùng</th><th>Số thư</th><th>Số người</th></tr></thead>
            <tbody>{st.partitions.map((p) => <tr key={p.name}><td>{p.name}</td><td>{p.messages}</td><td>{p.users}</td></tr>)}</tbody>
          </table>
        )}
      </section>
      <section className="log">
        <h3>Nhật ký</h3>
        {log.map((l, i) => <div key={i}><code>{l}</code></div>)}
      </section>
    </div>
  );
}
