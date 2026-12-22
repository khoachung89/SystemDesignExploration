import { useEffect, useState } from "react";
import Bars from "./Bars";
import { getJSON, send } from "./api";

type Minute = { minute: string; valid: number; invalid: number; late: number; dups: number; corrected: boolean };
type Agg = {
  partition?: number; leader?: boolean; processed?: number; duplicates?: number; late?: number; windows_closed?: number;
  rows_written?: number; rows_conflicted?: number; open_windows?: number; watermark?: number; max_event_ts?: number;
  lag_ms?: number; resumed_from?: string; replayed_after_restart?: number; checkpoints?: number; error?: string;
};
type Modes = { rps: number; dup_pct: number; late_pct: number; bot_rps: number; bot_ad: string; paused: boolean };
type Overview = {
  per_minute: Minute[];
  totals: { valid: number; invalid: number; late: number; dups: number; raw: number };
  aggregators: Agg[];
  streams: { partition: number; length?: number; archive_lag?: number | null; error?: string }[];
  generator: { modes?: Modes; sent?: number; dup_sent?: number; late_sent?: number; bot_sent?: number; late_waiting?: number; ads?: string[]; error?: string };
  ingest: { accepted?: number; rejected?: number; error?: string };
};
type TopAd = { ad_id: string; valid: number; invalid: number };
type Rec = { minute: string; arrivals: number; distinct_clicks: number; valid: number; invalid: number; late: number; dups: number; missing: number; explained: boolean; corrected: boolean };
type Cmp = { run_id: number; rows: number; ms: number; minutes_differ: number; applied: boolean;
  minutes: { minute: string; stream_valid: number; batch_valid: number; stream_invalid: number; batch_invalid: number; diff_valid: number; diff_invalid: number }[] };

const TABS = ["Tổng quan", "Từng quảng cáo", "Tình huống", "Đối soát"] as const;
const hm = (iso: string) => new Date(iso).toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit" });
const n = (x?: number | null) => (x ?? 0).toLocaleString("vi-VN");

export default function App() {
  const [tab, setTab] = useState<(typeof TABS)[number]>("Tổng quan");
  const [o, setO] = useState<Overview | null>(null);
  const [err, setErr] = useState("");
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const load = () => getJSON<Overview>("/api/overview?minutes=20").then((x) => (setO(x), setErr(""))).catch((e) => setErr(String(e)));
    load();
    const t = setInterval(() => (load(), setTick((k) => k + 1)), 4000);
    return () => clearInterval(t);
  }, []);
  const lag = Math.max(0, ...(o?.aggregators.map((a) => a.lag_ms ?? 0) ?? [0]));
  return (
    <div className="app">
      <header>
        <div className="brand"><span className="logo">◎</span><h1>Đếm Nhấp</h1><span className="muted">tổng hợp lượt click quảng cáo theo phút</span></div>
        <div className="status">
          <span className="pill">{o?.generator.modes ? `${o.generator.modes.rps + o.generator.modes.bot_rps} click/giây` : "–"}</span>
          <span className={lag > 5000 ? "pill bad" : "pill ok"}>trễ xử lý {(lag / 1000).toFixed(1)} giây</span>
        </div>
      </header>
      <nav>{TABS.map((t) => <button key={t} className={t === tab ? "on" : ""} onClick={() => setTab(t)}>{t}</button>)}</nav>
      {err && <div className="error">{err}</div>}
      <main>
        {tab === "Tổng quan" && o && <Dashboard o={o} tick={tick} />}
        {tab === "Từng quảng cáo" && o && <AdView ads={o.generator.ads ?? []} tick={tick} />}
        {tab === "Tình huống" && o && <Scenarios o={o} />}
        {tab === "Đối soát" && <Reconcile tick={tick} />}
      </main>
    </div>
  );
}

function Dashboard({ o, tick }: { o: Overview; tick: number }) {
  const [win, setWin] = useState(5);
  const [country, setCountry] = useState("");
  const [top, setTop] = useState<{ to: string | null; ads: TopAd[] }>({ to: null, ads: [] });
  const [countries, setCountries] = useState<string[]>([]);
  useEffect(() => {
    getJSON<{ to: string | null; ads: TopAd[] }>(`/api/top?minutes=${win}&n=8${country ? `&country=${country}` : ""}`).then(setTop).catch(() => {});
    getJSON<string[]>("/api/countries").then(setCountries).catch(() => {});
  }, [win, country, tick]);
  const bars = o.per_minute.map((m) => ({
    label: hm(m.minute), mark: m.corrected,
    parts: [
      { value: m.valid, cls: "valid", name: "hợp lệ" },
      { value: m.invalid, cls: "invalid", name: "bị loại (bot)" },
      { value: m.late, cls: "late", name: "đến muộn, chưa tính" },
    ],
  }));
  const maxTop = Math.max(1, ...top.ads.map((a) => a.valid));
  const t = o.totals;
  return (
    <>
      <div className="nums">
        <div><b>{n(t.raw)}</b>click thô đã lưu</div>
        <div><b>{n(t.valid)}</b>click hợp lệ đã đếm</div>
        <div><b>{n(t.invalid)}</b>bị loại vì bot</div>
        <div><b>{n(t.dups)}</b>bản trùng đã bỏ</div>
        <div><b>{n(t.late)}</b>đến sau khi phút đã đóng</div>
      </div>
      <div className="cols">
        <section>
          <h2>Click mỗi phút đã đóng</h2>
          <Bars bars={bars} />
          <p className="muted small">Chấm dưới cột: phút đã được tính lại từ dữ liệu thô. Phút đang mở chưa hiện.</p>
        </section>
        <section>
          <h2>Quảng cáo nhiều click nhất</h2>
          <div className="row">
            {[1, 5, 15, 60].map((m) => <button key={m} className={m === win ? "chip on" : "chip"} onClick={() => setWin(m)}>{m} phút</button>)}
            <select value={country} onChange={(e) => setCountry(e.target.value)}>
              <option value="">mọi nước</option>
              {countries.map((c) => <option key={c}>{c}</option>)}
            </select>
          </div>
          <table>
            <tbody>
              {top.ads.map((a, i) => (
                <tr key={a.ad_id}>
                  <td className="rank">{i + 1}</td><td>{a.ad_id}</td>
                  <td className="barcell"><span style={{ width: `${(a.valid / maxTop) * 100}%` }} /></td>
                  <td className="num">{n(a.valid)}</td>
                  <td className="num muted">{a.invalid ? `+${n(a.invalid)} bot` : ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {top.to && <p className="muted small">Tới hết phút {hm(top.to)}.</p>}
        </section>
      </div>
      <h2>Phân vùng</h2>
      <table>
        <thead><tr><th>Phân vùng</th><th>Đã xử lý</th><th>Cửa sổ mở</th><th>Mốc nước</th><th>Trễ</th><th>Ghi phút</th><th>Ghi trùng</th><th>Lưu thô còn chờ</th><th>Khởi động từ</th></tr></thead>
        <tbody>
          {o.aggregators.map((a, i) => (
            <tr key={i} className={a.error ? "down" : ""}>
              <td>{i}</td>
              {a.error ? <td colSpan={8} className="bad">không trả lời (đang khởi động lại?)</td> : <>
                <td>{n(a.processed)}</td><td>{a.open_windows}</td>
                <td>{a.watermark ? new Date(a.watermark).toLocaleTimeString("vi-VN") : "–"}</td>
                <td>{((a.lag_ms ?? 0) / 1000).toFixed(1)}s</td>
                <td>{n(a.rows_written)}</td>
                <td className={a.rows_conflicted ? "bad" : ""}>{n(a.rows_conflicted)}</td>
                <td>{n(o.streams[i]?.archive_lag)}</td>
                <td className="mono small">{a.resumed_from}{a.replayed_after_restart ? ` (đọc lại ${n(a.replayed_after_restart)})` : ""}</td>
              </>}
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

function AdView({ ads, tick }: { ads: string[]; tick: number }) {
  const [ad, setAd] = useState("ad-01");
  const [rows, setRows] = useState<{ minute: string; valid: number; invalid: number }[]>([]);
  useEffect(() => { getJSON<typeof rows>(`/api/ads/${ad}/clicks?minutes=30`).then(setRows).catch(() => {}); }, [ad, tick]);
  return (
    <section>
      <div className="row">
        <h2>Click mỗi phút của</h2>
        <select value={ad} onChange={(e) => setAd(e.target.value)}>{ads.map((a) => <option key={a}>{a}</option>)}</select>
      </div>
      <Bars bars={rows.map((r) => ({ label: hm(r.minute), parts: [
        { value: r.valid, cls: "valid", name: "hợp lệ" }, { value: r.invalid, cls: "invalid", name: "bị loại (bot)" }] }))} />
      <p className="muted small">Đây là câu hỏi điển hình của người mua quảng cáo: quảng cáo của tôi có bao nhiêu click trong M phút qua.</p>
    </section>
  );
}

function Scenarios({ o }: { o: Overview }) {
  const g = o.generator;
  const [m, setM] = useState<Modes>(g.modes ?? { rps: 50, dup_pct: 0, late_pct: 0, bot_rps: 0, bot_ad: "ad-07", paused: false });
  const [msg, setMsg] = useState("");
  const apply = async (next: Modes, note: string) => {
    setM(next);
    try { await send("POST", "/api/generator", next); setMsg(note); } catch (e) { setMsg(String(e)); }
  };
  const preset = (p: Partial<Modes>, note: string) => apply({ ...m, dup_pct: 0, late_pct: 0, bot_rps: 0, ...p }, note);
  return (
    <div className="cols">
      <section>
        <h2>Lưu lượng giả lập</h2>
        <label className="slider">Click thường mỗi giây: <b>{m.rps}</b>
          <input type="range" min={0} max={500} step={10} value={m.rps} onChange={(e) => setM({ ...m, rps: +e.target.value })} onMouseUp={() => apply(m, "Đã đổi lưu lượng")} onTouchEnd={() => apply(m, "Đã đổi lưu lượng")} /></label>
        <h3>Tình huống</h3>
        <div className="presets">
          <button onClick={() => preset({}, "Bình thường")}>Bình thường</button>
          <button onClick={() => preset({ dup_pct: 30 }, "30% lô được gửi hai lần: xem cột 'bản trùng đã bỏ'")}>Gửi trùng 30%</button>
          <button onClick={() => preset({ late_pct: 10 }, "10% click bị giữ 30 đến 90 giây rồi mới gửi")}>10% click đến muộn</button>
          <button onClick={() => preset({ bot_rps: 40 }, `Một IP bấm ${m.bot_ad} 40 lần mỗi giây`)}>Bot bấm {m.bot_ad}</button>
        </div>
        <h3>Sự cố</h3>
        <div className="presets">
          {o.aggregators.map((_, i) => (
            <button key={i} className="danger" onClick={async () => { await send("POST", `/api/aggregators/${i}/crash`); setMsg(`Bộ tổng hợp phân vùng ${i} đã thoát mà không lưu mốc. Khởi động lại nó và xem cột 'Khởi động từ'.`); }}>
              Làm sập bộ tổng hợp phân vùng {i}
            </button>
          ))}
        </div>
        {msg && <div className="note">{msg}</div>}
      </section>
      <section>
        <h2>Đã gửi</h2>
        <div className="nums">
          <div><b>{n(g.sent)}</b>click đã gửi</div>
          <div><b>{n(g.dup_sent)}</b>gửi lại (trùng)</div>
          <div><b>{n(g.late_sent)}</b>gửi muộn</div>
          <div><b>{n(g.late_waiting)}</b>đang bị giữ</div>
          <div><b>{n(g.bot_sent)}</b>từ bot</div>
          <div><b>{n(o.ingest.rejected)}</b>bị từ chối khi nhận</div>
        </div>
        <p className="muted small">Mỗi click có một mã riêng. Gửi trùng giữ nguyên mã, nên bộ tổng hợp nhận ra và chỉ đếm một lần.</p>
      </section>
    </div>
  );
}

function Reconcile({ tick }: { tick: number }) {
  const [rec, setRec] = useState<{ rows: Rec[] } | null>(null);
  const [cmp, setCmp] = useState<Cmp | null>(null);
  const [msg, setMsg] = useState("");
  useEffect(() => { getJSON<{ rows: Rec[] }>("/api/reconcile?minutes=20").then(setRec).catch(() => {}); }, [tick]);
  const run = async () => {
    try { setCmp(await send<Cmp>("POST", "/api/recalc", { minutes: 20 })); setMsg(""); } catch (e) { setMsg(String(e)); }
  };
  const apply = async () => {
    if (!cmp) return;
    try { const r = await send<{ applied_rows: number }>("POST", `/api/recalc/${cmp.run_id}/apply`); setMsg(`Đã thay ${r.applied_rows} dòng bằng số tính lại.`); setCmp({ ...cmp, applied: true }); }
    catch (e) { setMsg(String(e)); }
  };
  return (
    <div className="cols">
      <section>
        <h2>Đối soát: dữ liệu thô so với số đã đếm</h2>
        <table>
          <thead><tr><th>Phút</th><th>Lượt nhận</th><th>Click khác nhau</th><th>Đã đếm</th><th>Đến muộn</th><th>Chênh</th></tr></thead>
          <tbody>
            {rec?.rows.map((r) => (
              <tr key={r.minute} className={r.explained ? "" : "warnrow"}>
                <td>{hm(r.minute)}{r.corrected && <span className="tag">đã tính lại</span>}</td>
                <td>{n(r.arrivals)}</td><td>{n(r.distinct_clicks)}</td><td>{n(r.valid + r.invalid)}</td>
                <td>{n(r.late)}</td>
                <td className={r.explained ? "ok" : "bad"}>{r.missing ? n(r.missing) : "0"}{r.explained ? " ✓" : " ?"}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="muted small">Lượt nhận gồm cả bản gửi trùng. Chênh = click khác nhau − đã đếm; ✓ nghĩa là chênh đúng bằng số click đến muộn, không có click nào mất.</p>
      </section>
      <section>
        <h2>Tính lại từ dữ liệu thô</h2>
        <p className="small">Chạy cùng luật đếm bằng SQL trên toàn bộ click thô, kể cả click đến muộn, rồi so với số của luồng.</p>
        <button className="primary" onClick={run}>Tính lại 20 phút gần nhất</button>
        {cmp && (
          <>
            <p className="small">{cmp.rows} dòng trong {cmp.ms} ms. {cmp.minutes_differ} phút có chênh lệch.</p>
            <table>
              <thead><tr><th>Phút</th><th>Luồng</th><th>Tính lại</th><th>Chênh</th></tr></thead>
              <tbody>
                {cmp.minutes.map((r) => (
                  <tr key={r.minute} className={r.diff_valid || r.diff_invalid ? "warnrow" : ""}>
                    <td>{hm(r.minute)}</td><td>{n(r.stream_valid)}</td><td>{n(r.batch_valid)}</td>
                    <td>{r.diff_valid ? `+${n(r.diff_valid)}` : "0"}{r.diff_invalid ? ` (bot ${r.diff_invalid > 0 ? "+" : ""}${r.diff_invalid})` : ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!cmp.applied && cmp.minutes_differ > 0 && <button onClick={apply}>Dùng số tính lại cho các phút này</button>}
          </>
        )}
        {msg && <div className="note">{msg}</div>}
      </section>
    </div>
  );
}
