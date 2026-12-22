import { useEffect, useState } from "react";
import { api, num, type Player, post, type Rank, type Row } from "./api";
import Lab from "./Lab";

const ME_KEY = "dinhbang.me";

export default function App() {
  const [tab, setTab] = useState<"board" | "lab">("board");
  const [top, setTop] = useState<Row[]>([]);
  const [live, setLive] = useState(false);
  const [flash, setFlash] = useState<Set<number>>(new Set());
  const [me, setMe] = useState<Player | null>(() => JSON.parse(localStorage.getItem(ME_KEY) ?? "null"));
  const [myRank, setMyRank] = useState<Rank | null>(null);
  const [name, setName] = useState("");
  const [q, setQ] = useState("");
  const [found, setFound] = useState<Player[]>([]);
  const [look, setLook] = useState<{ p: Player; r: Rank } | null>(null);
  const [msg, setMsg] = useState("");

  // Live top 10 over Server-Sent Events; highlight rows whose points changed.
  useEffect(() => {
    const es = new EventSource("/api/events");
    es.onopen = () => setLive(true);
    es.onerror = () => setLive(false);
    es.addEventListener("top", (e) => {
      const rows = (JSON.parse((e as MessageEvent).data) as { rows: Row[] }).rows;
      setTop((old) => {
        const before = new Map(old.map((r) => [r.player_id, r.points]));
        setFlash(new Set(rows.filter((r) => before.get(r.player_id) !== r.points).map((r) => r.player_id)));
        return rows;
      });
    });
    return () => es.close();
  }, []);

  const loadMine = (p = me) => p && api<Rank>(`/api/players/${p.id}/rank?around=3`).then(setMyRank).catch(() => {});
  useEffect(() => { loadMine(); }, [me?.id]);

  async function join(e: React.FormEvent) {
    e.preventDefault();
    try {
      const p = await post<Player>("/api/players", { name });
      localStorage.setItem(ME_KEY, JSON.stringify(p));
      setMe(p); setName("");
    } catch (err) { setMsg((err as Error).message); }
  }

  async function play(kind: "thắng nhỏ" | "thắng lớn") {
    if (!me) return;
    const points = kind === "thắng lớn" ? 40 + Math.floor(Math.random() * 60) : 5 + Math.floor(Math.random() * 20);
    try {
      const r = await post<{ points: number; rank: number }>("/api/matches", { player_id: me.id, points });
      setMsg(`+${points} điểm, giờ có ${num(r.points)} điểm, hạng ${num(r.rank)}`);
      loadMine();
    } catch (err) { setMsg((err as Error).message); }
  }

  async function search(e: React.FormEvent) {
    e.preventDefault();
    setFound(await api<Player[]>(`/api/players?q=${encodeURIComponent(q)}`));
  }
  async function lookAt(p: Player) {
    setLook({ p, r: await api<Rank>(`/api/players/${p.id}/rank?around=4`) });
  }

  return (
    <div className="app">
      <header>
        <span className="brand">▲ Đỉnh Bảng</span>
        <nav>
          <button className={tab === "board" ? "on" : ""} onClick={() => setTab("board")}>Bảng xếp hạng</button>
          <button className={tab === "lab" ? "on" : ""} onClick={() => setTab("lab")}>Phòng thí nghiệm</button>
        </nav>
        <span className={`live ${live ? "on" : ""}`}>{live ? "● trực tiếp" : "○ mất kết nối"}</span>
      </header>
      {msg && <div className="flash" onClick={() => setMsg("")}>{msg}</div>}
      {tab === "lab" ? <Lab /> : (
        <main>
          <section className="top">
            <h2>Top 10 tháng này</h2>
            <ol>
              {top.map((r) => (
                <li key={r.player_id} className={`${flash.has(r.player_id) ? "flash-row" : ""} ${me?.id === r.player_id ? "mine" : ""}`}>
                  <span className={`medal m${r.rank}`}>{r.rank}</span>
                  <span className="who">{r.name}</span>
                  <b>{num(r.points)}</b>
                </li>
              ))}
              {!top.length && <li className="empty">Chưa ai có điểm tháng này.</li>}
            </ol>
          </section>

          <section className="me">
            {me ? (
              <>
                <h2>{me.name}</h2>
                <p className="big">{myRank?.rank ? <>Hạng <b>{num(myRank.rank)}</b> / {num(myRank.players ?? 0)} · {num(myRank.points ?? 0)} điểm</> : "Chưa có điểm tháng này"}</p>
                <div className="actions">
                  <button className="primary" onClick={() => play("thắng nhỏ")}>Thắng một trận (5–24 điểm)</button>
                  <button className="primary" onClick={() => play("thắng lớn")}>Thắng lớn (40–99 điểm)</button>
                  <button onClick={() => { localStorage.removeItem(ME_KEY); setMe(null); setMyRank(null); }}>Đổi người chơi</button>
                </div>
                {myRank && myRank.neighbors.length > 0 && <Around rows={myRank.neighbors} me={me.id} />}
              </>
            ) : (
              <form onSubmit={join}>
                <h2>Vào chơi</h2>
                <input placeholder="tên của bạn" value={name} onChange={(e) => setName(e.target.value)} />
                <button className="primary" disabled={!name.trim()}>Vào</button>
              </form>
            )}
          </section>

          <section className="find">
            <h2>Tìm người chơi</h2>
            <form onSubmit={search}>
              <input placeholder="tên, ví dụ bot-" value={q} onChange={(e) => setQ(e.target.value)} />
              <button>Tìm</button>
            </form>
            <div className="found">
              {found.map((p) => <button key={p.id} className="link" onClick={() => lookAt(p)}>{p.name}</button>)}
            </div>
            {look && (
              <>
                <p>{look.p.name}: {look.r.rank ? <>hạng <b>{num(look.r.rank)}</b>, {num(look.r.points ?? 0)} điểm</> : "chưa có điểm tháng này"}</p>
                <Around rows={look.r.neighbors} me={look.p.id} />
              </>
            )}
          </section>
        </main>
      )}
    </div>
  );
}

function Around({ rows, me }: { rows: Row[]; me: number }) {
  return (
    <table className="around">
      <tbody>
        {rows.map((r) => (
          <tr key={r.player_id} className={r.player_id === me ? "mine" : ""}>
            <td>{num(r.rank)}</td><td>{r.name}</td><td>{num(r.points)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
