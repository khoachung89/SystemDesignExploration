import { useEffect, useState } from "react";
import { api, num, post } from "./api";

type Stats = { month: string; players: number; shards: number[]; matches: number; single_set_bytes: number | null; redis_used_mb: number | null };
type Times = { single: number; sharded: number; postgres: number };
type Compare = { players: number; probe_player: number; top10_us: Times; rank_us: Times;
  same_answer: { top10: boolean; rank: boolean; postgres_rank: number; redis_rank: number } };
type Month = { month: string; matches: number; players: number };

const us = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(1)} ms` : `${n} µs`);

export default function Lab() {
  const [s, setS] = useState<Stats | null>(null);
  const [c, setC] = useState<Compare | null>(null);
  const [months, setMonths] = useState<Month[]>([]);
  const [players, setPlayers] = useState(50000);
  const [matches, setMatches] = useState(200000);
  const [busy, setBusy] = useState("");
  const [log, setLog] = useState<string[]>([]);
  const say = (x: string) => setLog((l) => [`${new Date().toLocaleTimeString("vi-VN")}  ${x}`, ...l].slice(0, 30));

  const refresh = () => {
    api<Stats>("/api/lab/stats").then(setS).catch(() => {});
    api<Month[]>("/api/months").then(setMonths).catch(() => {});
  };
  useEffect(() => { refresh(); }, []);

  async function run(label: string, fn: () => Promise<unknown>) {
    setBusy(label);
    try { say(`${label}: ${JSON.stringify(await fn())}`); } catch (e) { say(`${label}: lỗi, ${(e as Error).message}`); }
    setBusy(""); refresh();
  }

  const bar = (v: number, max: number) => <i style={{ width: `${Math.max(2, (100 * Math.log10(v + 1)) / Math.log10(max + 1))}%` }} />;
  const max = c ? Math.max(c.top10_us.postgres, c.rank_us.postgres) : 1;

  return (
    <div className="lab">
      <section>
        <h3>Dữ liệu tháng {s?.month}</h3>
        {s && <ul className="facts">
          <li><b>{num(s.players)}</b> người chơi có điểm, <b>{num(s.matches)}</b> trận trong PostgreSQL</li>
          <li>1 sorted set: {s.single_set_bytes ? `${(s.single_set_bytes / 1048576).toFixed(1)} MB` : "–"}; Redis dùng tổng {s.redis_used_mb ?? "–"} MB</li>
          <li>4 mảnh: {s.shards.map(num).join(" · ")}</li>
        </ul>}
        <div className="row">
          <label>Người chơi <input type="number" value={players} onChange={(e) => setPlayers(+e.target.value)} /></label>
          <label>Trận <input type="number" value={matches} onChange={(e) => setMatches(+e.target.value)} /></label>
          <button className="primary" disabled={!!busy} onClick={() => run("tạo dữ liệu", () => post("/api/lab/seed", { players, matches }))}>Tạo dữ liệu giả</button>
        </div>
        <div className="row">
          <button disabled={!!busy} onClick={() => run("xóa bảng trong Redis", () => post("/api/lab/wipe"))}>Giả lập mất Redis</button>
          <button disabled={!!busy} onClick={() => run("dựng lại từ PostgreSQL", () => post("/api/lab/rebuild"))}>Dựng lại từ PostgreSQL</button>
        </div>
        {busy && <p className="busy">Đang {busy}…</p>}
        <h3>Các tháng</h3>
        <table><tbody>{months.map((m) => <tr key={m.month}><td>{m.month}</td><td>{num(m.matches)} trận</td><td>{num(m.players)} người</td></tr>)}</tbody></table>
      </section>

      <section>
        <h3>Cùng câu hỏi, ba cách trả lời</h3>
        <button className="primary" disabled={!!busy} onClick={() => run("so sánh", async () => { const r = await api<Compare>("/api/lab/compare"); setC(r); return r.same_answer; })}>Đo (30 lần, lấy trung vị)</button>
        {c && <>
          <p>Bảng có {num(c.players)} người; người được hỏi hạng là #{c.probe_player} (hạng {num(c.same_answer.redis_rank)}).</p>
          {(["top10_us", "rank_us"] as const).map((k) => (
            <div key={k} className="bars">
              <h4>{k === "top10_us" ? "Top 10" : "Hạng của một người"}</h4>
              {(["single", "sharded", "postgres"] as const).map((w) => (
                <div key={w} className={`b ${w}`}>
                  <span>{w === "single" ? "1 sorted set" : w === "sharded" ? "4 mảnh, gộp lại" : "PostgreSQL GROUP BY"}</span>
                  <div>{bar(c[k][w], max)}</div>
                  <b>{us(c[k][w])}</b>
                </div>
              ))}
            </div>
          ))}
          <p className="note">Thanh dùng thang log. Cả ba cách {c.same_answer.top10 && c.same_answer.rank && c.same_answer.postgres_rank === c.same_answer.redis_rank ? "cho cùng một kết quả" : "KHÔNG khớp nhau"}.</p>
        </>}
      </section>

      <section className="log">
        <h3>Nhật ký</h3>
        {log.map((l, i) => <div key={i}>{l}</div>)}
      </section>
    </div>
  );
}
