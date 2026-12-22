import { useEffect, useMemo, useRef, useState } from "react";
import { api, Conv, Stats, User, convTitle, time } from "./api";
import { useChat } from "./useChat";

const SEED_USERS = [1, 2, 3, 4, 5];

export default function App() {
  const [users, setUsers] = useState<User[]>([]);
  const [left, setLeft] = useState(1);
  const [right, setRight] = useState(2);
  const [stats, setStats] = useState<Stats | null>(null);
  const [epoch, setEpoch] = useState(0);

  useEffect(() => {
    const load = async () => {
      try {
        const { token } = await api.login(1);
        setUsers(await api.users(token));
      } catch {
        /* the server may still be starting */
      }
    };
    void load();
    const id = window.setInterval(load, 5000);
    return () => window.clearInterval(id);
  }, [epoch]);

  useEffect(() => {
    const load = () => api.stats().then(setStats).catch(() => setStats(null));
    load();
    const id = window.setInterval(load, 2000);
    return () => window.clearInterval(id);
  }, []);

  const byId = useMemo(() => new Map(users.map((u) => [u.id, u])), [users]);

  async function reset() {
    await api.reset();
    setEpoch((e) => e + 1);
  }

  return (
    <div className="page">
      <h1>Chương 12 · Hệ thống chat</h1>
      <p className="lead">
        Hai cửa sổ bên dưới là hai người dùng khác nhau. Mỗi cửa sổ hỏi <code>/api/connect</code> để được chỉ tới một server chat, rồi
        giữ một kết nối WebSocket tới đúng server đó. Tin nhắn giữa hai người ở hai server khác nhau đi qua Redis pub/sub.
      </p>

      <ServerPanel stats={stats} onReset={reset} />

      <div className="panes">
        <Pane key={`l-${left}-${epoch}`} userId={left} setUser={setLeft} users={byId} />
        <Pane key={`r-${right}-${epoch}`} userId={right} setUser={setRight} users={byId} />
      </div>
    </div>
  );
}

function ServerPanel({ stats, onReset }: { stats: Stats | null; onReset: () => void }) {
  if (!stats) return <div className="card muted">Đang chờ server chat…</div>;
  return (
    <div className="card">
      <div className="row between">
        <h2>Các server chat</h2>
        <button onClick={onReset}>Xoá dữ liệu, gieo lại</button>
      </div>
      <div className="servers">
        {stats.servers.map((s) => (
          <div key={s.id} className={`server ${s.alive ? "" : "dead"}`}>
            <b>{s.id}</b>
            <span className={`dot ${s.alive ? "on" : "off"}`} />
            <div className="small">{s.sockets} kết nối · {s.users} người</div>
            <div className="small muted">đã giao {s.delivered} khung tin</div>
          </div>
        ))}
        <div className="server info">
          <div className="small">Tin đã lưu: <b>{stats.counters.messages ?? 0}</b></div>
          <div className="small">Tin gửi lại bị bỏ qua: <b>{stats.counters.duplicates ?? 0}</b></div>
          <div className="small">Người đang online: <b>{stats.online_users}</b></div>
        </div>
      </div>
      <p className="small muted">
        Thử tắt một server (<code>docker compose stop chat-2</code>): các cửa sổ đang nối tới nó nhận mã đóng 1012, hỏi lại
        discovery và chuyển sang server còn sống, sau đó lấy bù tin bị lỡ theo số thứ tự.
      </p>
    </div>
  );
}

function Pane({ userId, setUser, users }: { userId: number; setUser: (n: number) => void; users: Map<number, User> }) {
  const chat = useChat(userId);
  const [open, setOpen] = useState<number | null>(null);
  const [draft, setDraft] = useState("");
  const lastTyping = useRef(0);
  const bottom = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (chat.state === "open" && chat.convs.length === 0) void chat.refreshConvs();
  }, [chat.state]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (open === null && chat.convs.length) setOpen(chat.convs[0].id);
  }, [chat.convs, open]);

  useEffect(() => {
    if (open !== null && chat.token) void chat.loadHistory(open);
  }, [open, chat.token]); // eslint-disable-line react-hooks/exhaustive-deps

  const conv = chat.convs.find((c) => c.id === open);
  const msgs = open !== null ? chat.messages[open] ?? [] : [];
  const pend = open !== null ? chat.pending[open] ?? [] : [];

  // reading the open conversation marks it read
  useEffect(() => {
    const last = msgs[msgs.length - 1];
    if (conv && last && last.seq > conv.last_read_seq) chat.markRead(conv.id, last.seq);
    bottom.current?.scrollIntoView({ block: "end" });
  }, [msgs.length, open]); // eslint-disable-line react-hooks/exhaustive-deps

  const online = (uid: number) => chat.presence[uid]?.online ?? users.get(uid)?.online ?? false;
  const me = users.get(userId);
  const typers = open !== null ? Object.keys(chat.typing[open] ?? {}).map(Number).filter((u) => u !== userId) : [];

  function submit() {
    const text = draft.trim();
    if (!text || open === null) return;
    chat.send(open, text);
    setDraft("");
  }

  function onType(v: string) {
    setDraft(v);
    if (open !== null && Date.now() - lastTyping.current > 1500) {
      lastTyping.current = Date.now();
      chat.raw({ t: "typing", conv: open });
    }
  }

  return (
    <div className="card pane">
      <div className="row between">
        <label className="who">
          <span className="avatar" style={{ background: me?.color ?? "#999" }}>{me?.name[0] ?? "?"}</span>
          <select value={userId} onChange={(e) => setUser(Number(e.target.value))}>
            {SEED_USERS.map((id) => (
              <option key={id} value={id}>{users.get(id)?.name ?? `#${id}`}</option>
            ))}
          </select>
        </label>
        <div className="row">
          <span className={`badge ${chat.state}`}>{stateText(chat.state)}</span>
          {chat.server && <span className="badge srv">{chat.server}</span>}
          <button className="small" onClick={chat.dropConnection} title="Đóng WebSocket để xem client tự nối lại">Ngắt mạng</button>
        </div>
      </div>

      <div className="chat">
        <ul className="convs">
          {chat.convs.map((c) => (
            <li key={c.id} className={c.id === open ? "active" : ""} onClick={() => setOpen(c.id)}>
              <div className="row between">
                <span className="title">
                  {c.kind === "direct" && <PresenceDot on={online(c.members.find((m) => m !== userId) ?? 0)} />}
                  {convTitle(c, userId, users)}
                </span>
                {c.unread > 0 && <span className="unread">{c.unread}</span>}
              </div>
              <div className="small muted ellipsis">{c.last_body ?? "chưa có tin"}</div>
            </li>
          ))}
        </ul>

        <div className="thread">
          {conv ? (
            <>
              <div className="thread-head">
                <b>{convTitle(conv, userId, users)}</b>
                <span className="small muted"> · {conv.member_count} thành viên</span>
                <div className="small muted">
                  {conv.members.filter((m) => m !== userId).map((m) => (
                    <span key={m} className="member"><PresenceDot on={online(m)} />{users.get(m)?.name ?? m}</span>
                  ))}
                </div>
              </div>
              <div className="msgs">
                {msgs.map((m) => (
                  <Bubble key={m.seq} conv={conv} mine={m.sender === userId} seq={m.seq} sender={users.get(m.sender)}
                    text={m.text} ts={m.ts} me={userId} users={users} />
                ))}
                {pend.map((p) => (
                  <div key={p.cid} className="bubble mine pending">
                    <div>{p.text}</div>
                    <div className="meta">đang gửi…</div>
                  </div>
                ))}
                <div ref={bottom} />
              </div>
              <div className="typing small muted">
                {typers.length > 0 && `${typers.map((u) => users.get(u)?.name ?? u).join(", ")} đang gõ…`}
              </div>
              <form className="compose" onSubmit={(e) => { e.preventDefault(); submit(); }}>
                <input value={draft} onChange={(e) => onType(e.target.value)} placeholder="Nhập tin nhắn…" />
                <button type="submit">Gửi</button>
              </form>
            </>
          ) : (
            <div className="muted small">Chọn một cuộc trò chuyện</div>
          )}
        </div>
      </div>

      <details>
        <summary className="small">Nhật ký kết nối ({chat.log.length})</summary>
        <ul className="log">
          {chat.log.map((l, i) => (
            <li key={i} className="small"><span className="muted">{time(l.at)}</span> {l.text}</li>
          ))}
        </ul>
      </details>
    </div>
  );
}

function Bubble(props: { conv: Conv; mine: boolean; seq: number; sender?: User; text: string; ts: number; me: number; users: Map<number, User> }) {
  const { conv, mine, seq, sender, text, ts, me, users } = props;
  // who else has read up to this message (only shown on my own messages)
  const readers = mine
    ? Object.entries(conv.reads).filter(([u, s]) => Number(u) !== me && s >= seq).map(([u]) => users.get(Number(u))?.name ?? u)
    : [];
  return (
    <div className={`bubble ${mine ? "mine" : ""}`}>
      {!mine && conv.kind === "group" && <div className="from" style={{ color: sender?.color }}>{sender?.name}</div>}
      <div>{text}</div>
      <div className="meta">
        #{seq} · {time(ts)}
        {mine && (readers.length ? ` · đã xem: ${readers.join(", ")}` : " · đã gửi")}
      </div>
    </div>
  );
}

function PresenceDot({ on }: { on: boolean }) {
  return <span className={`dot ${on ? "on" : "off"}`} title={on ? "online" : "offline"} />;
}

function stateText(s: string) {
  return { connecting: "đang kết nối", open: "đã kết nối", reconnecting: "đang nối lại", closed: "đã đóng" }[s] ?? s;
}
