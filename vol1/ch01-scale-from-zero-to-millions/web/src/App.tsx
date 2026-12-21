import { useCallback, useEffect, useState } from "react";
import { API_BASE, call, onCall, whoAnswers, type CallRecord, type Info, type Post } from "./api";

export default function App() {
  const [user, setUser] = useState<string | null>(localStorage.getItem("ch01.name"));

  return (
    <div className="page">
      <header>
        <h1>Chương 1 · Từ 0 đến hàng triệu người dùng</h1>
        <p className="muted">
          Giao diện này được phục vụ bởi "CDN" (nginx tĩnh). Mọi lời gọi API đi qua load balancer tới{" "}
          <code>{API_BASE || "(cùng domain)"}</code>.
        </p>
      </header>

      <div className="grid">
        <section className="col">
          <SystemPanel />
          <LoadBalancerDemo />
          <CallLog />
        </section>
        <section className="col">
          {user ? (
            <>
              <div className="card row">
                <span>
                  Xin chào <b>{user}</b>. Phiên đăng nhập nằm trong Redis, nên replica nào cũng nhận ra bạn.
                </span>
                <button
                  className="link"
                  onClick={() => {
                    localStorage.removeItem("ch01.token");
                    localStorage.removeItem("ch01.name");
                    setUser(null);
                  }}
                >
                  Đăng xuất
                </button>
              </div>
              <Composer />
            </>
          ) : (
            <Login onLogin={setUser} />
          )}
          <PostList />
        </section>
      </div>
    </div>
  );
}

function Login({ onLogin }: { onLogin: (name: string) => void }) {
  const [name, setName] = useState("");
  const [err, setErr] = useState("");
  return (
    <form
      className="card"
      onSubmit={async (e) => {
        e.preventDefault();
        try {
          const r = await call<{ token: string; name: string }>("POST", "/api/sessions", { name });
          localStorage.setItem("ch01.token", r.token);
          localStorage.setItem("ch01.name", r.name);
          onLogin(r.name);
        } catch (e) {
          setErr(String((e as Error).message));
        }
      }}
    >
      <h2>Đăng nhập</h2>
      <p className="muted">Chỉ cần một cái tên, để minh hoạ phiên đăng nhập dùng chung.</p>
      <div className="row">
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Tên của bạn" maxLength={40} />
        <button disabled={!name.trim()}>Vào</button>
      </div>
      {err && <p className="error">{err}</p>}
    </form>
  );
}

function Composer() {
  const [content, setContent] = useState("");
  const [err, setErr] = useState("");
  return (
    <form
      className="card"
      onSubmit={async (e) => {
        e.preventDefault();
        try {
          await call<Post>("POST", "/api/posts", { content });
          setContent("");
          setErr("");
          window.dispatchEvent(new Event("posts:changed"));
        } catch (e) {
          setErr(String((e as Error).message));
        }
      }}
    >
      <h2>Viết bài</h2>
      <p className="muted">
        Bài được ghi vào DB primary, rồi một message được đẩy vào hàng đợi. Worker xử lý sau vài giây và đổi trạng thái
        thành "đã xử lý".
      </p>
      <textarea value={content} onChange={(e) => setContent(e.target.value)} rows={3} maxLength={1000} />
      <div className="row">
        <button disabled={!content.trim()}>Đăng</button>
        {err && <span className="error">{err}</span>}
      </div>
    </form>
  );
}

function PostList() {
  const [posts, setPosts] = useState<Post[]>([]);
  const [meta, setMeta] = useState("");

  const load = useCallback(async () => {
    try {
      const started = performance.now();
      const data = await call<Post[]>("GET", "/api/posts");
      setPosts(data);
      setMeta(`tải lúc ${new Date().toLocaleTimeString()} · ${Math.round(performance.now() - started)} ms`);
    } catch (e) {
      setMeta(String((e as Error).message));
    }
  }, []);

  useEffect(() => {
    load();
    const t = setInterval(load, 4000);
    window.addEventListener("posts:changed", load);
    return () => {
      clearInterval(t);
      window.removeEventListener("posts:changed", load);
    };
  }, [load]);

  return (
    <div className="card">
      <div className="row spread">
        <h2>Bài mới nhất</h2>
        <span className="muted small">{meta}</span>
      </div>
      {posts.length === 0 && <p className="muted">Chưa có bài nào.</p>}
      <ul className="posts">
        {posts.map((p) => (
          <li key={p.id}>
            <div className="row spread">
              <b>{p.author}</b>
              <span className={`badge ${p.status}`}>
                {p.status === "processed" ? `đã xử lý · ${p.word_count} từ` : "đang chờ worker…"}
              </span>
            </div>
            <p>{p.content}</p>
            <span className="muted small">
              #{p.id} · {new Date(p.created_at).toLocaleString()}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function SystemPanel() {
  const [info, setInfo] = useState<Info | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    const load = () =>
      call<Info>("GET", "/api/info", undefined, true)
        .then((i) => {
          setInfo(i);
          setErr("");
        })
        .catch((e) => setErr(String(e.message)));
    load();
    const t = setInterval(load, 3000);
    return () => clearInterval(t);
  }, []);

  if (err) return <div className="card error">Không gọi được API: {err}</div>;
  if (!info) return <div className="card muted">Đang tải trạng thái hệ thống…</div>;
  const total = info.cache.hits + info.cache.misses;
  const ratio = total ? Math.round((info.cache.hits * 100) / total) : 0;
  return (
    <div className="card">
      <h2>Trạng thái hệ thống</h2>
      <table className="kv">
        <tbody>
          <tr>
            <td>DB primary</td>
            <td><Dot ok={info.database.primary === "up"} /> {info.database.primary}</td>
          </tr>
          <tr>
            <td>DB replica</td>
            <td>
              <Dot ok={info.database.replica === "up"} /> {info.database.replica}
              {info.database.replica_lag_seconds !== undefined && ` · trễ ${info.database.replica_lag_seconds}s`}
            </td>
          </tr>
          <tr>
            <td>Cache</td>
            <td>
              <Dot ok={info.cache.status === "up"} /> {info.cache.hits} hit / {info.cache.misses} miss ({ratio}% hit)
            </td>
          </tr>
          <tr>
            <td>Hàng đợi</td>
            <td>
              <Dot ok={info.queue.status === "up"} /> {info.queue.length} message, {info.queue.pending} đang xử lý
            </td>
          </tr>
          <tr>
            <td>Replica trả lời</td>
            <td><code>{info.instance}</code></td>
          </tr>
        </tbody>
      </table>
      <p className="muted small">
        Độ trễ replica tính từ giao dịch cuối cùng được áp dụng, nên khi không có ai ghi, con số này tăng dần là bình
        thường.
      </p>
    </div>
  );
}

function Dot({ ok }: { ok: boolean }) {
  return <span className={`dot ${ok ? "ok" : "bad"}`} />;
}

function LoadBalancerDemo() {
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    const result: Record<string, number> = {};
    const answers = await Promise.all(Array.from({ length: 30 }, () => whoAnswers().catch(() => "lỗi")));
    answers.forEach((a) => (result[a] = (result[a] ?? 0) + 1));
    setCounts(result);
    setBusy(false);
  };
  const max = Math.max(1, ...Object.values(counts));
  return (
    <div className="card">
      <div className="row spread">
        <h2>Load balancer</h2>
        <button onClick={run} disabled={busy}>
          {busy ? "Đang gửi…" : "Gửi 30 request"}
        </button>
      </div>
      <p className="muted small">Mỗi request được nginx chuyển tới một replica API. Thử tắt một replica rồi bấm lại.</p>
      {Object.entries(counts)
        .sort()
        .map(([name, n]) => (
          <div key={name} className="bar">
            <code>{name}</code>
            <div className="track">
              <div className="fill" style={{ width: `${(n * 100) / max}%` }} />
            </div>
            <span>{n}</span>
          </div>
        ))}
    </div>
  );
}

function CallLog() {
  const [rows, setRows] = useState<CallRecord[]>([]);
  useEffect(() => onCall((r) => setRows((prev) => [r, ...prev].slice(0, 12))), []);
  return (
    <div className="card">
      <h2>Nhật ký request</h2>
      <p className="muted small">Lấy từ các header X-Served-By, X-Cache và X-Data-Source mà API trả về.</p>
      <table className="log">
        <thead>
          <tr>
            <th>Request</th>
            <th>Replica</th>
            <th>Cache</th>
            <th>Nguồn dữ liệu</th>
            <th>ms</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.at + r.path + r.ms}>
              <td>
                {r.method} {r.path} <span className="muted">{r.status}</span>
              </td>
              <td><code>{r.servedBy}</code></td>
              <td className={r.cache === "HIT" ? "hit" : ""}>{r.cache}</td>
              <td>{r.source}</td>
              <td>{r.ms}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
