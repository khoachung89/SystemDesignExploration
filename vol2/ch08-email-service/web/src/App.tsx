import { useCallback, useEffect, useState } from "react";
import { api, getToken, post, setToken, type Folder, type Thread } from "./api";
import { Compose, type Draft } from "./Compose";
import { ThreadView } from "./ThreadView";
import { Lab } from "./Lab";

const NAMES: Record<string, string> = {
  inbox: "Hộp thư đến", sent: "Đã gửi", spam: "Thư rác", archive: "Lưu trữ", trash: "Thùng rác",
};

type Me = { id: number; address: string; name: string };
type Hit = { id: number; thread_id: number; folder: string; subject: string; snippet: string; from_addr: string; received_at: string };

function Login({ onDone }: { onDone: (m: Me) => void }) {
  const [users, setUsers] = useState<{ address: string; name: string }[]>([]);
  const [err, setErr] = useState("");
  useEffect(() => { api<{ address: string; name: string }[]>("/api/users/demo").then(setUsers).catch((e) => setErr(e.message)); }, []);
  const pick = async (address: string) => {
    try {
      const r = await post<{ token: string } & Me>("/api/login", { address });
      setToken(r.token);
      onDone(await api<Me>("/api/me"));
    } catch (e) { setErr((e as Error).message); }
  };
  return (
    <div className="login">
      <h1>Ô Thư</h1>
      <p>Bản demo: chọn một người để đăng nhập, không cần mật khẩu.</p>
      {users.map((u) => (
        <button key={u.address} onClick={() => pick(u.address)}>
          <b>{u.name}</b><span>{u.address}</span>
        </button>
      ))}
      {err && <p className="err">{err}</p>}
    </div>
  );
}

export default function App() {
  const [me, setMe] = useState<Me | null>(null);
  const [tab, setTab] = useState<"mail" | "lab">("mail");
  const [folder, setFolder] = useState("inbox");
  const [folders, setFolders] = useState<Folder[]>([]);
  const [threads, setThreads] = useState<Thread[]>([]);
  const [open, setOpen] = useState<number | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<{ ms: number; results: Hit[] } | null>(null);
  const [live, setLive] = useState(false);
  const [flash, setFlash] = useState("");

  useEffect(() => {
    if (getToken()) api<Me>("/api/me").then(setMe).catch(() => setToken(""));
  }, []);

  const refresh = useCallback(async () => {
    if (!getToken()) return;
    const [f, t] = await Promise.all([
      api<Folder[]>("/api/folders"),
      api<Thread[]>(`/api/threads?folder=${folder}`),
    ]);
    setFolders(f);
    setThreads(t);
  }, [folder]);

  useEffect(() => { if (me) refresh(); }, [me, refresh]);

  // Live updates: the server pushes an event when mail arrives or a send
  // finishes, so the list refreshes without polling.
  useEffect(() => {
    if (!me) return;
    const es = new EventSource(`/api/events?token=${encodeURIComponent(getToken())}`);
    es.addEventListener("hello", () => setLive(true));
    es.onerror = () => setLive(false);
    es.onmessage = (ev) => {
      const e = JSON.parse(ev.data);
      if (e.type === "new") setFlash(`Có thư mới trong ${NAMES[e.folder] ?? e.folder}`);
      if (e.type === "outbound") setFlash(`Gửi tới ${e.rcpt}: ${e.status} (${e.code})`);
      refresh();
    };
    return () => es.close();
  }, [me, refresh]);

  useEffect(() => { if (flash) { const t = setTimeout(() => setFlash(""), 4000); return () => clearTimeout(t); } }, [flash]);

  if (!me) return <Login onDone={setMe} />;

  const search = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!q.trim()) { setHits(null); return; }
    setHits(await api(`/api/search?q=${encodeURIComponent(q)}`));
  };

  return (
    <div className="app">
      <header>
        <span className="brand">Ô Thư</span>
        <nav>
          <button className={tab === "mail" ? "on" : ""} onClick={() => setTab("mail")}>Thư</button>
          <button className={tab === "lab" ? "on" : ""} onClick={() => setTab("lab")}>Phòng thí nghiệm</button>
        </nav>
        <form onSubmit={search}>
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Tìm thư (gõ không dấu cũng được)" />
        </form>
        <span className={`dot ${live ? "live" : ""}`} title={live ? "Đang nhận cập nhật trực tiếp" : "Mất kết nối trực tiếp"} />
        <span className="who">{me.name} · {me.address}</span>
        <button className="link" onClick={() => { setToken(""); setMe(null); }}>Đổi người</button>
      </header>
      {flash && <div className="flash">{flash}</div>}
      {tab === "lab" ? <Lab me={me.address} /> : (
        <main>
          <aside>
            <button className="compose" onClick={() => setDraft({ to: "", cc: "", subject: "", body: "" })}>Viết thư</button>
            {folders.map((f) => (
              <button key={f.folder} className={f.folder === folder && !hits ? "on" : ""}
                onClick={() => { setFolder(f.folder); setOpen(null); setHits(null); }}>
                <span>{NAMES[f.folder]}</span>{f.unread > 0 && <b>{f.unread}</b>}
              </button>
            ))}
          </aside>
          <section className="list">
            {hits ? (
              <>
                <div className="listhead">{hits.results.length} kết quả · {hits.ms} ms <button className="link" onClick={() => setHits(null)}>Đóng</button></div>
                {hits.results.map((h) => (
                  <div key={h.id} className={`row ${open === h.thread_id ? "sel" : ""}`} onClick={() => setOpen(h.thread_id)}>
                    <div className="from">{h.from_addr}<small>{NAMES[h.folder]}</small></div>
                    <div className="subj">{h.subject || "(không tiêu đề)"}</div>
                    <div className="snip">{h.snippet}</div>
                  </div>
                ))}
              </>
            ) : (
              <>
                <div className="listhead">{NAMES[folder]}</div>
                {threads.length === 0 && <p className="empty">Chưa có thư.</p>}
                {threads.map((t) => (
                  <div key={t.thread_id} className={`row ${t.unread ? "unread" : ""} ${open === t.thread_id ? "sel" : ""}`}
                    onClick={() => setOpen(t.thread_id)}>
                    <div className="from">
                      {t.starred && "★ "}{t.from_name || t.from_addr}{t.count > 1 && <em> ({t.count})</em>}
                      <small>{new Date(t.last_at).toLocaleString("vi-VN", { hour: "2-digit", minute: "2-digit", day: "2-digit", month: "2-digit" })}</small>
                    </div>
                    <div className="subj">{t.has_attachment && "📎 "}{t.subject || "(không tiêu đề)"}</div>
                    <div className="snip">{t.snippet}</div>
                  </div>
                ))}
              </>
            )}
          </section>
          <section className="view">
            {open ? (
              <ThreadView id={open} onChanged={refresh} onClosed={() => { setOpen(null); refresh(); }}
                onReply={(d) => setDraft(d)} />
            ) : <p className="empty">Chọn một cuộc hội thoại để đọc.</p>}
          </section>
        </main>
      )}
      {draft && <Compose draft={draft} onClose={() => setDraft(null)}
        onSent={(m) => { setDraft(null); setFlash(m); refresh(); }} />}
    </div>
  );
}
