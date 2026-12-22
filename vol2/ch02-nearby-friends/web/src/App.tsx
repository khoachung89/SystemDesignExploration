import { useEffect, useMemo, useRef, useState } from "react";

type User = { id: number; name: string; home: { lat: number; lng: number } };
type Demo = { id: number; name: string; friends: number };
type Friend = { id: number; name: string; position: { lat: number; lng: number; at: number } | null };
type Near = { id: number; lat: number; lng: number; at: number; d: number };
type Hit = { id: number; name: string; friend: boolean };
type Pt = { lat: number; lng: number; at: string };

const RADII = [1000, 2000, 5000, 10000, 30000];
const ago = (ms: number) => {
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  return s < 60 ? `${s} giây trước` : `${Math.round(s / 60)} phút trước`;
};
const fmtM = (m: number) => (m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${m} m`);

export default function App() {
  const [demo, setDemo] = useState<Demo[]>([]);
  const [token, setToken] = useState<string | null>(null);
  const [me, setMe] = useState<User | null>(null);
  const [pos, setPos] = useState<{ lat: number; lng: number } | null>(null);
  const [radius, setRadius] = useState(5000);
  const [friends, setFriends] = useState<Friend[]>([]);
  const [near, setNear] = useState<Map<number, Near>>(new Map());
  const [status, setStatus] = useState("chưa kết nối");
  const [replica, setReplica] = useState("");
  const [events, setEvents] = useState(0);
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<Hit[]>([]);
  const [trail, setTrail] = useState<Pt[]>([]);
  const [walk, setWalk] = useState(false);
  const ws = useRef<WebSocket | null>(null);

  useEffect(() => {
    fetch("/api/demo-users").then((r) => r.json()).then(setDemo).catch(() => setStatus("API chưa sẵn sàng"));
  }, []);

  const authed = (path: string, init: RequestInit = {}) =>
    fetch(path, { ...init, headers: { ...(init.headers ?? {}), authorization: `Bearer ${token}` } });

  async function signIn(id: number) {
    const r = await fetch("/api/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ user_id: id }) });
    const body = await r.json();
    setMe(body.user);
    setToken(body.token);
    setNear(new Map());
    setTrail([]);
  }

  const loadFriends = () => token && authed("/api/me/friends").then((r) => r.json()).then(setFriends);

  // One WebSocket per signed-in user; reconnect with a growing, jittered delay.
  useEffect(() => {
    if (!token) return;
    let stop = false;
    let tries = 0;
    let timer: ReturnType<typeof setTimeout>;
    const open = () => {
      const proto = location.protocol === "https:" ? "wss" : "ws";
      const s = new WebSocket(`${proto}://${location.host}/ws?token=${token}`);
      ws.current = s;
      setStatus("đang kết nối…");
      s.onopen = () => {
        tries = 0;
        setStatus("đã kết nối");
      };
      s.onmessage = (e) => {
        const m = JSON.parse(e.data);
        setEvents((n) => n + 1);
        if (m.t === "hello") {
          setReplica(m.replica);
          if (m.me) setPos({ lat: m.me.lat, lng: m.me.lng });
          s.send(JSON.stringify({ t: "radius", m: radius }));
        } else if (m.t === "nearby") {
          setNear(new Map((m.friends as Near[]).map((f) => [f.id, f])));
        } else if (m.t === "friend") {
          setNear((prev) => new Map(prev).set(m.id, m));
        } else if (m.t === "gone") {
          setNear((prev) => {
            const n = new Map(prev);
            n.delete(m.id);
            return n;
          });
        }
      };
      s.onclose = () => {
        if (stop) return;
        setStatus("mất kết nối, đang thử lại");
        const wait = Math.min(15000, 500 * 2 ** tries++) * (0.5 + Math.random());
        timer = setTimeout(open, wait);
      };
    };
    open();
    loadFriends();
    return () => {
      stop = true;
      clearTimeout(timer);
      ws.current?.close();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  const sendPos = (lat: number, lng: number) => {
    setPos({ lat, lng });
    ws.current?.readyState === WebSocket.OPEN && ws.current.send(JSON.stringify({ t: "loc", lat, lng }));
  };

  useEffect(() => {
    if (ws.current?.readyState === WebSocket.OPEN) ws.current.send(JSON.stringify({ t: "radius", m: radius }));
  }, [radius]);

  // "Đi dạo": move a little every 3 seconds, like a phone in a pocket.
  useEffect(() => {
    if (!walk || !pos) return;
    const t = setInterval(() => {
      setPos((p) => {
        if (!p) return p;
        const lat = p.lat + (Math.random() - 0.5) * 0.0008;
        const lng = p.lng + (Math.random() - 0.5) * 0.0008;
        ws.current?.send(JSON.stringify({ t: "loc", lat, lng }));
        return { lat, lng };
      });
    }, 3000);
    return () => clearInterval(t);
  }, [walk, pos === null]);

  useEffect(() => {
    if (!token || q.trim().length < 2) return setHits([]);
    const t = setTimeout(() => authed(`/api/users/search?q=${encodeURIComponent(q.trim())}`).then((r) => r.json()).then(setHits), 250);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, token]);

  async function toggleFriend(id: number, add: boolean) {
    await authed(`/api/me/friends/${id}`, { method: add ? "POST" : "DELETE" });
    setHits((h) => h.map((x) => (x.id === id ? { ...x, friend: add } : x)));
    loadFriends();
  }

  async function showTrail() {
    setTrail(await authed("/api/me/history?minutes=60").then((r) => r.json()));
  }

  const names = useMemo(() => new Map(friends.map((f) => [f.id, f.name])), [friends]);
  const nearList = [...near.values()].sort((a, b) => a.d - b.d);

  if (!me) {
    return (
      <div className="pick">
        <h1>
          <span className="logo">●●</span> Gần Nhau
        </h1>
        <p>Xem bạn bè nào đang ở gần, cập nhật trực tiếp. Chọn một người để vào vai:</p>
        <div className="grid">
          {demo.map((u) => (
            <button key={u.id} onClick={() => signIn(u.id)}>
              <b>{u.name}</b>
              <span>#{u.id} · {u.friends} bạn</span>
            </button>
          ))}
        </div>
        <p className="muted">{status}</p>
      </div>
    );
  }

  return (
    <div className="app">
      <header>
        <div>
          <h1>
            <span className="logo">●●</span> Gần Nhau
          </h1>
          <p className="muted">
            {me.name} (#{me.id}) · <i className={status === "đã kết nối" ? "dot on" : "dot"} /> {status}
            {replica && ` qua ${replica}`} · {events} tin đã nhận
          </p>
        </div>
        <div className="actions">
          <select value={radius} onChange={(e) => setRadius(Number(e.target.value))}>
            {RADII.map((r) => (
              <option key={r} value={r}>
                trong {fmtM(r)}
              </option>
            ))}
          </select>
          <button className={walk ? "on" : ""} onClick={() => setWalk(!walk)} disabled={!pos}>
            {walk ? "Dừng đi dạo" : "Đi dạo"}
          </button>
          <button onClick={showTrail}>Đường đi 1 giờ qua</button>
          <button
            onClick={() => {
              setMe(null);
              setToken(null);
            }}
          >
            Đổi người
          </button>
        </div>
      </header>
      <main>
        <Radar me={pos} radius={radius} near={nearList} names={names} trail={trail} onPick={sendPos} home={me.home} />
        <aside>
          <h2>
            Bạn bè ở gần <span className="count">{nearList.length}</span>
          </h2>
          {!pos && <p className="muted">Bấm lên bản đồ để báo vị trí của bạn.</p>}
          <ol className="near">
            {nearList.map((f) => (
              <li key={f.id}>
                <b>{names.get(f.id) ?? `#${f.id}`}</b>
                <span>{fmtM(f.d)}</span>
                <small>{ago(f.at)}</small>
              </li>
            ))}
          </ol>
          <h2>Tìm và kết bạn</h2>
          <input placeholder="Tên, ví dụ Lan" value={q} onChange={(e) => setQ(e.target.value)} />
          <ul className="hits">
            {hits.map((h) => (
              <li key={h.id}>
                <span>
                  {h.name} <small>#{h.id}</small>
                </span>
                <button onClick={() => toggleFriend(h.id, !h.friend)}>{h.friend ? "Huỷ kết bạn" : "Kết bạn"}</button>
              </li>
            ))}
          </ul>
          <p className="muted">
            {friends.length} bạn, {friends.filter((f) => f.position).length} đang chia sẻ vị trí.
          </p>
        </aside>
      </main>
    </div>
  );
}

function Radar(props: {
  me: { lat: number; lng: number } | null;
  home: { lat: number; lng: number };
  radius: number;
  near: Near[];
  names: Map<number, string>;
  trail: Pt[];
  onPick: (lat: number, lng: number) => void;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const W = 640;
  const H = 520;
  const centre = props.me ?? props.home;
  // Fit the radius circle into the canvas with some margin.
  const pxPerM = (Math.min(W, H) * 0.42) / props.radius;
  const k = Math.cos((centre.lat * Math.PI) / 180);
  const toPx = (lat: number, lng: number): [number, number] => [
    W / 2 + (lng - centre.lng) * 111_320 * k * pxPerM,
    H / 2 - (lat - centre.lat) * 111_320 * pxPerM,
  ];

  useEffect(() => {
    const c = ref.current!;
    const dpr = window.devicePixelRatio || 1;
    c.width = W * dpr;
    c.height = H * dpr;
    const g = c.getContext("2d")!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = "#14213d";
    g.fillRect(0, 0, W, H);
    // Rings at quarter radii.
    g.strokeStyle = "rgba(252, 163, 17, 0.25)";
    for (let i = 1; i <= 4; i++) {
      g.beginPath();
      g.arc(W / 2, H / 2, ((props.radius * i) / 4) * pxPerM, 0, Math.PI * 2);
      g.stroke();
    }
    g.fillStyle = "rgba(229, 229, 229, 0.5)";
    g.font = "11px system-ui";
    g.fillText(fmtM(props.radius), W / 2 + props.radius * pxPerM + 4, H / 2);

    if (props.trail.length > 1) {
      g.strokeStyle = "rgba(120, 200, 255, 0.7)";
      g.beginPath();
      props.trail.forEach((p, i) => {
        const [x, y] = toPx(p.lat, p.lng);
        if (i === 0) g.moveTo(x, y);
        else g.lineTo(x, y);
      });
      g.stroke();
    }

    for (const f of props.near) {
      const [x, y] = toPx(f.lat, f.lng);
      const age = (Date.now() - f.at) / 60000;
      g.fillStyle = age < 1 ? "#fca311" : age < 5 ? "#e0a458" : "#8d8d8d";
      g.beginPath();
      g.arc(x, y, 6, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = "#e5e5e5";
      g.font = "12px system-ui";
      g.fillText(props.names.get(f.id) ?? `#${f.id}`, x + 9, y + 4);
    }
    if (props.me) {
      g.fillStyle = "#ffffff";
      g.beginPath();
      g.arc(W / 2, H / 2, 7, 0, Math.PI * 2);
      g.fill();
      g.strokeStyle = "#fca311";
      g.lineWidth = 3;
      g.stroke();
      g.lineWidth = 1;
    }
  });

  return (
    <canvas
      ref={ref}
      className="radar"
      style={{ width: W, height: H }}
      onClick={(e) => {
        const r = (e.target as HTMLElement).getBoundingClientRect();
        const x = ((e.clientX - r.left) / r.width) * W;
        const y = ((e.clientY - r.top) / r.height) * H;
        const lat = centre.lat - (y - H / 2) / (111_320 * pxPerM);
        const lng = centre.lng + (x - W / 2) / (111_320 * k * pxPerM);
        props.onPick(+lat.toFixed(6), +lng.toFixed(6));
      }}
    />
  );
}
