import { useEffect, useMemo, useRef, useState } from "react";
import { api, post, dong, clock, STATUS, reason, type MD, type BookMsg, type Trade, type Sym, type Account, type Order, type HistOrder, type Candle, type OrderResp } from "./api";
import { Cluster } from "./Cluster";
import { Lab } from "./Lab";

const PEOPLE = Array.from({ length: 20 }, (_, i) => `nd${String(i + 1).padStart(2, "0")}`);

// One EventSource for the whole page. When the primary changes, the gateway
// closes the stream and the browser reconnects by itself.
function useMarket() {
  const [books, setBooks] = useState<Record<string, BookMsg>>({});
  const [tape, setTape] = useState<Trade[]>([]);
  const [live, setLive] = useState(false);
  const [seq, setSeq] = useState(0);
  useEffect(() => {
    const es = new EventSource("/api/stream");
    es.addEventListener("md", (e) => {
      const m: MD = JSON.parse((e as MessageEvent).data);
      setLive(true);
      setSeq(m.seq);
      if (Object.keys(m.books).length) setBooks((b) => ({ ...b, ...m.books }));
      if (m.trades?.length) setTape((t) => [...m.trades!.slice().reverse(), ...t].slice(0, 300));
    });
    es.onerror = () => setLive(false);
    return () => es.close();
  }, []);
  return { books, tape, live, seq };
}

function Depth({ book, tick, onPick }: { book?: BookMsg; tick: number; onPick: (p: number) => void }) {
  if (!book) return <p className="muted">Đang chờ dữ liệu…</p>;
  const asks = book.asks.slice(0, 8).reverse();
  const bids = book.bids.slice(0, 8);
  const maxQ = Math.max(1, ...asks.map((l) => l.qty), ...bids.map((l) => l.qty));
  const spread = book.asks[0] && book.bids[0] ? book.asks[0].price - book.bids[0].price : null;
  const row = (l: { price: number; qty: number; orders: number }, side: "ask" | "bid") => (
    <tr key={side + l.price} className={side} onClick={() => onPick(l.price)} title="Bấm để lấy giá này">
      <td className="num">{dong(l.price)}</td>
      <td className="num bar-cell"><span className="bar" style={{ width: `${(l.qty / maxQ) * 100}%` }} />{dong(l.qty)}</td>
      <td className="num muted">{l.orders}</td>
    </tr>
  );
  return (
    <table className="depth">
      <thead><tr><th>Giá</th><th>Khối lượng</th><th>Số lệnh</th></tr></thead>
      <tbody>
        {asks.map((l) => row(l, "ask"))}
        <tr className="mid"><td colSpan={3}>Khớp gần nhất <b>{dong(book.stats.last)}</b>{spread !== null && <> · chênh lệch {spread / tick} bước giá</>}</td></tr>
        {bids.map((l) => row(l, "bid"))}
      </tbody>
    </table>
  );
}

function Candles({ symbol, base, version }: { symbol: string; base: number; version: number }) {
  const [rows, setRows] = useState<Candle[]>([]);
  useEffect(() => {
    api<Candle[]>(`/api/history/candles?symbol=${symbol}&minutes=40`).then(setRows).catch(() => setRows([]));
  }, [symbol, version]);
  if (!rows.length) return <p className="muted">Chưa có nến nào. Nến 1 phút được tính từ kho báo cáo PostgreSQL.</p>;
  const W = 560, H = 180, pad = 4;
  const hi = Math.max(...rows.map((r) => r.high), base), lo = Math.min(...rows.map((r) => r.low), base);
  const y = (p: number) => pad + ((hi - p) / Math.max(1, hi - lo)) * (H - 2 * pad);
  const step = W / Math.max(rows.length, 20);
  const vmax = Math.max(...rows.map((r) => r.volume));
  return (
    <svg viewBox={`0 0 ${W} ${H + 40}`} className="candles" role="img" aria-label={`Biểu đồ nến 1 phút của ${symbol}`}>
      <line x1={0} x2={W} y1={y(base)} y2={y(base)} className="baseline" />
      {rows.map((r, i) => {
        const x = i * step + step / 2, up = r.close >= r.open;
        return (
          <g key={r.minute} className={up ? "up" : "down"}>
            <title>{`${new Date(r.minute).toLocaleTimeString("vi-VN")} mở ${dong(r.open)} cao ${dong(r.high)} thấp ${dong(r.low)} đóng ${dong(r.close)} · ${dong(r.volume)} cp`}</title>
            <line x1={x} x2={x} y1={y(r.high)} y2={y(r.low)} />
            <rect x={x - step * 0.3} width={step * 0.6} y={Math.min(y(r.open), y(r.close))} height={Math.max(1, Math.abs(y(r.open) - y(r.close)))} />
            <rect x={x - step * 0.3} width={step * 0.6} y={H + 38 - (r.volume / vmax) * 30} height={(r.volume / vmax) * 30} className="vol" />
          </g>
        );
      })}
      <text x={W - 4} y={y(base) - 4} textAnchor="end" className="axis">tham chiếu {dong(base)}</text>
    </svg>
  );
}

function Ticket({ sym, account, price, setPrice, onDone }: { sym: Sym; account: string; price: number; setPrice: (n: number) => void; onDone: () => void }) {
  const [side, setSide] = useState<"buy" | "sell">("buy");
  const [type, setType] = useState<"limit" | "market">("limit");
  const [tif, setTif] = useState<"gtc" | "ioc">("gtc");
  const [qty, setQty] = useState(10);
  const [res, setRes] = useState<OrderResp | null>(null);
  const [err, setErr] = useState("");
  const send = async () => {
    setErr("");
    try {
      const r = await post<OrderResp>("/api/orders", { account, symbol: sym.code, side, type, price, qty, tif });
      setRes(r);
      onDone();
    } catch (e) { setErr(String((e as Error).message)); }
  };
  return (
    <div className="ticket">
      <div className="seg">
        <button className={side === "buy" ? "on buy" : ""} onClick={() => setSide("buy")}>Mua</button>
        <button className={side === "sell" ? "on sell" : ""} onClick={() => setSide("sell")}>Bán</button>
      </div>
      <div className="seg small">
        <button className={type === "limit" ? "on" : ""} onClick={() => setType("limit")}>Lệnh giới hạn</button>
        <button className={type === "market" ? "on" : ""} onClick={() => setType("market")}>Lệnh thị trường</button>
      </div>
      {type === "limit" && (
        <label>Giá <input type="number" step={sym.tick} min={sym.band_lo} max={sym.band_hi} value={price} onChange={(e) => setPrice(+e.target.value)} />
          <span className="hint">bước {sym.tick}, biên độ {dong(sym.band_lo)}–{dong(sym.band_hi)}</span></label>
      )}
      <label>Khối lượng <input type="number" min={1} value={qty} onChange={(e) => setQty(+e.target.value)} /></label>
      {type === "limit" && (
        <label>Hiệu lực
          <select value={tif} onChange={(e) => setTif(e.target.value as "gtc" | "ioc")}>
            <option value="gtc">GTC: chờ trong sổ đến khi khớp hoặc hủy</option>
            <option value="ioc">IOC: khớp ngay phần được, hủy phần còn lại</option>
          </select></label>
      )}
      {type === "market" && <p className="hint">Cổng biến lệnh thị trường thành lệnh IOC ở mép biên độ, nên không bao giờ khớp ở giá vô lý.</p>}
      <button className={"primary " + side} onClick={send}>{side === "buy" ? "Đặt mua" : "Đặt bán"} {qty} {sym.code}</button>
      {err && <p className="bad">{err}</p>}
      {res && (
        <p className={res.status === "rejected" ? "bad" : "good"}>
          {res.order_id ? `Lệnh #${res.order_id}: ` : ""}{STATUS[res.status] ?? res.status}{res.reason ? ` (${reason(res.reason)})` : ""}
          {res.latency_us > 0 && <span className="muted"> · {(res.latency_us / 1000).toFixed(1)} ms{res.tries > 1 ? `, gửi ${res.tries} lần` : ""}</span>}
        </p>
      )}
    </div>
  );
}

function Mine({ account, version, onCancel }: { account: string; version: number; onCancel: () => void }) {
  const [acct, setAcct] = useState<{ account: Account; open: Order[] } | null>(null);
  const [hist, setHist] = useState<HistOrder[]>([]);
  useEffect(() => {
    api<{ account: Account; open: Order[] }>(`/api/accounts/${account}`).then(setAcct).catch(() => setAcct(null));
    api<HistOrder[]>(`/api/history/orders?account=${account}&limit=12`).then(setHist).catch(() => setHist([]));
  }, [account, version]);
  const cancel = async (id: number) => {
    await api(`/api/orders/${id}?account=${account}`, { method: "DELETE" });
    onCancel();
  };
  if (!acct) return <p className="muted">Tài khoản chưa có tiền. Vào tab Thí nghiệm, bấm "Nạp tiền mẫu".</p>;
  const a = acct.account;
  return (
    <>
      <div className="kv">
        <div><span>Tiền dùng được</span><b>{dong(a.cash)} ₫</b></div>
        <div><span>Tiền đang giữ cho lệnh mua</span><b>{dong(a.cash_held)} ₫</b></div>
        {Object.keys(a.pos).sort().map((s) => (
          <div key={s}><span>{s}</span><b>{dong(a.pos[s])}</b>{a.pos_held[s] ? <em> + {dong(a.pos_held[s])} đang giữ</em> : null}</div>
        ))}
      </div>
      <h4>Lệnh đang chờ ({acct.open.length})</h4>
      {acct.open.length === 0 ? <p className="muted">Không có.</p> : (
        <table className="list">
          <tbody>{acct.open.slice(-8).reverse().map((o) => (
            <tr key={o.id}><td>#{o.id}</td><td className={o.side}>{o.side === "buy" ? "Mua" : "Bán"} {o.symbol}</td>
              <td className="num">{dong(o.price)}</td><td className="num">{o.left}/{o.qty}</td>
              <td><button className="link" onClick={() => cancel(o.id)}>Hủy</button></td></tr>
          ))}</tbody>
        </table>
      )}
      <h4>Lịch sử lệnh (từ kho báo cáo)</h4>
      <table className="list">
        <tbody>{hist.map((o) => (
          <tr key={o.id}><td>#{o.id}</td><td className={o.side}>{o.side === "buy" ? "Mua" : "Bán"} {o.symbol}</td>
            <td className="num">{dong(o.price)}</td><td className="num">{o.filled}/{o.qty}</td>
            <td className="muted">{STATUS[o.status] ?? o.status}{o.reason ? ` · ${reason(o.reason)}` : ""}</td></tr>
        ))}</tbody>
      </table>
    </>
  );
}

function Market() {
  const { books, tape, live, seq } = useMarket();
  const [syms, setSyms] = useState<Sym[]>([]);
  const [code, setCode] = useState("MAY");
  const [account, setAccount] = useState("nd01");
  const [price, setPrice] = useState(25000);
  const [version, setVersion] = useState(0);
  const lastCode = useRef("");
  useEffect(() => {
    const load = () => api<Sym[]>("/api/symbols").then(setSyms).catch(() => {});
    load();
    const t = setInterval(() => { load(); setVersion((v) => v + 1); }, 5000);
    return () => clearInterval(t);
  }, []);
  const sym = syms.find((s) => s.code === code);
  useEffect(() => {
    if (sym && lastCode.current !== code) { lastCode.current = code; setPrice(sym.last - (sym.last % sym.tick)); }
  }, [sym, code]);
  const myTape = useMemo(() => tape.filter((t) => t.symbol === code).slice(0, 25), [tape, code]);
  if (!sym) return <p className="muted">Đang kết nối tới cổng…</p>;
  const book = books[code];
  const last = book?.stats.last ?? sym.last;
  const chg = ((last - sym.base) / sym.base) * 100;
  return (
    <>
      <div className="symbar">
        {syms.map((s) => {
          const l = books[s.code]?.stats.last ?? s.last, c = ((l - s.base) / s.base) * 100;
          return (
            <button key={s.code} className={"sym " + (s.code === code ? "on" : "")} onClick={() => setCode(s.code)}>
              <b>{s.code}</b><span>{dong(l)}</span><em className={c >= 0 ? "up" : "down"}>{c >= 0 ? "+" : ""}{c.toFixed(2)}%</em>
            </button>
          );
        })}
        <span className={"live " + (live ? "on" : "")}>{live ? `● trực tiếp · seq ${dong(seq)}` : "○ đang nối lại"}</span>
      </div>
      <div className="grid3">
        <section className="card">
          <h3>Sổ lệnh {code}</h3>
          <p className="muted small">{sym.name}. Giá tham chiếu {dong(sym.base)}, hôm nay {chg >= 0 ? "+" : ""}{chg.toFixed(2)}%, {dong(book?.stats.volume ?? 0)} cp, {dong(book?.stats.trades ?? 0)} lần khớp.</p>
          <Depth book={book} tick={sym.tick} onPick={setPrice} />
        </section>
        <section className="card">
          <h3>Đặt lệnh</h3>
          <label>Tài khoản <select value={account} onChange={(e) => setAccount(e.target.value)}>{PEOPLE.map((p) => <option key={p}>{p}</option>)}</select></label>
          <Ticket sym={sym} account={account} price={price} setPrice={setPrice} onDone={() => setVersion((v) => v + 1)} />
          <Mine account={account} version={version} onCancel={() => setVersion((v) => v + 1)} />
        </section>
        <section className="card">
          <h3>Khớp lệnh vừa xong</h3>
          <table className="list tape">
            <thead><tr><th>Giờ</th><th>Giá</th><th>KL</th><th>Bên chủ động</th></tr></thead>
            <tbody>{myTape.map((t) => (
              <tr key={t.eseq}><td className="muted">{clock(t.ts)}</td><td className={"num " + (t.aggressor === "buy" ? "buy" : "sell")}>{dong(t.price)}</td>
                <td className="num">{t.qty}</td><td className="muted">{t.aggressor === "buy" ? `${t.buyer} mua` : `${t.seller} bán`}</td></tr>
            ))}</tbody>
          </table>
        </section>
      </div>
      <section className="card">
        <h3>Nến 1 phút {code}</h3>
        <Candles symbol={code} base={sym.base} version={version} />
      </section>
    </>
  );
}

export default function App() {
  const [tab, setTab] = useState<"market" | "cluster" | "lab">("market");
  return (
    <div className="app">
      <header>
        <div className="brand"><span className="logo">◆</span> Phiên Chợ <small>sàn giao dịch mô phỏng · Tập 2, chương 13</small></div>
        <nav>
          <button className={tab === "market" ? "on" : ""} onClick={() => setTab("market")}>Sàn</button>
          <button className={tab === "cluster" ? "on" : ""} onClick={() => setTab("cluster")}>Cụm máy khớp lệnh</button>
          <button className={tab === "lab" ? "on" : ""} onClick={() => setTab("lab")}>Thí nghiệm</button>
        </nav>
      </header>
      <main>{tab === "market" ? <Market /> : tab === "cluster" ? <Cluster /> : <Lab />}</main>
      <footer>Mã MAY, GOM, GIO và mọi tài khoản đều là giả lập. Không có tiền thật nào ở đây.</footer>
    </div>
  );
}
