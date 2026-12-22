import { useEffect, useState } from "react";
import { api, download, kb, post, type Msg } from "./api";
import type { Draft } from "./Compose";

export function ThreadView({ id, onChanged, onClosed, onReply }: {
  id: number; onChanged: () => void; onClosed: () => void; onReply: (d: Draft) => void;
}) {
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [err, setErr] = useState("");
  useEffect(() => {
    api<{ messages: Msg[] }>(`/api/threads/${id}`)
      .then((r) => { setMsgs(r.messages); setErr(""); onChanged(); })
      .catch((e) => setErr(e.message));
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (err) return <p className="err">{err}</p>;
  if (!msgs.length) return null;
  const last = msgs[msgs.length - 1];
  const inSpam = msgs.some((m) => m.folder === "spam");
  const move = async (folder: string) => { await post(`/api/threads/${id}/move`, { folder }); onClosed(); };

  return (
    <div className="thread">
      <h2>{msgs[0].subject || "(không tiêu đề)"}</h2>
      <div className="actions">
        <button onClick={() => onReply({
          to: last.folder === "sent" ? last.to.join(", ") : last.from_addr, cc: "",
          subject: last.subject.toLowerCase().startsWith("re:") ? last.subject : `Re: ${last.subject}`,
          body: "", reply_to: last.id,
        })}>Trả lời</button>
        {inSpam ? <button onClick={() => move("inbox")}>Không phải thư rác</button>
          : <button onClick={() => move("spam")}>Đánh dấu thư rác</button>}
        <button onClick={() => move("archive")}>Lưu trữ</button>
        <button onClick={() => move("trash")}>Xóa</button>
        <button onClick={async () => { await post(`/api/threads/${id}/star`); onChanged(); }}>Gắn sao</button>
        <button onClick={async () => { await post(`/api/threads/${id}/unread`); onClosed(); }}>Đánh dấu chưa đọc</button>
      </div>
      {msgs.map((m) => (
        <article key={m.id} className={m.folder === "sent" ? "mine" : ""}>
          <div className="meta">
            <b>{m.from_name || m.from_addr}</b> &lt;{m.from_addr}&gt;
            <span>{new Date(m.sent_at).toLocaleString("vi-VN")}</span>
          </div>
          <div className="meta small">tới {m.to.join(", ")}{m.cc.length > 0 && ` · cc ${m.cc.join(", ")}`}</div>
          {m.spam_score > 0 && (
            <div className="spam">Điểm rác {m.spam_score}: {m.spam_why}</div>
          )}
          <pre>{m.body}</pre>
          {m.attachments.map((a) => (
            <button key={a.idx} className="att" onClick={() => download(m.id, a)}>📎 {a.filename} · {kb(a.size)}</button>
          ))}
          <details><summary>Message-ID</summary><code>{m.message_id}</code></details>
        </article>
      ))}
    </div>
  );
}
