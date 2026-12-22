import { useEffect, useState } from "react";
import { api, post, vnd, time, STATUS, acct, type Product, type Checkout, type Detail, type Txn } from "./api";
import Lab from "./Lab";

type Tab = "shop" | "orders" | "ledger" | "recon" | "lab";
const TABS: [Tab, string][] = [["shop", "Cửa hàng"], ["orders", "Đơn hàng"], ["ledger", "Sổ cái"], ["recon", "Đối soát"], ["lab", "Thí nghiệm"]];

export default function App() {
  const result = location.pathname.match(/^\/ket-qua\/([0-9a-f-]+)/)?.[1];
  const [tab, setTab] = useState<Tab>(result ? "orders" : "shop");
  const [open, setOpen] = useState<string | null>(result ?? null);
  return (
    <div className="app">
      <header>
        <span className="brand">Cổng Trả</span>
        <nav>{TABS.map(([t, l]) => <button key={t} className={tab === t ? "on" : ""} onClick={() => { setTab(t); history.replaceState(null, "", "/"); }}>{l}</button>)}</nav>
        <span className="tag">sàn nhỏ, ba người bán, một cổng thanh toán giả</span>
      </header>
      {tab === "shop" && <Shop />}
      {tab === "orders" && <Orders open={open} setOpen={setOpen} />}
      {tab === "ledger" && <Ledger />}
      {tab === "recon" && <Recon />}
      {tab === "lab" && <Lab />}
    </div>
  );
}

function Shop() {
  const [products, setProducts] = useState<Product[]>([]);
  const [cart, setCart] = useState<Record<string, number>>({});
  const [buyer, setBuyer] = useState(localStorage.getItem("congtra.buyer") ?? "");
  const [key, setKey] = useState(() => crypto.randomUUID());
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { api<Product[]>("/api/catalog").then(setProducts); }, []);
  const lines = Object.entries(cart).filter(([, q]) => q > 0);
  const total = lines.reduce((s, [id, q]) => s + (products.find((p) => p.id === id)?.price ?? 0) * q, 0);
  const sellers = [...new Set(lines.map(([id]) => products.find((p) => p.id === id)?.seller))];

  async function pay() {
    setBusy(true); setErr("");
    localStorage.setItem("congtra.buyer", buyer);
    try {
      // The key is made once per cart. A double click, or a retry after a
      // network error, sends the same key and gets the same checkout back.
      const co = await post<Checkout>("/api/checkouts", { buyer: buyer || "khách", cart: lines.map(([product_id, qty]) => ({ product_id, qty })) }, key);
      if (co.pay_url) location.href = co.pay_url;
      else { setErr("Cổng thanh toán chưa trả lời; đơn vẫn được lưu và sẽ tự thử lại. Xem ở tab Đơn hàng."); setKey(crypto.randomUUID()); setCart({}); }
    } catch (e) { setErr((e as Error).message); }
    setBusy(false);
  }

  return (
    <main className="shop">
      <section className="products">
        {products.map((p) => (
          <div key={p.id} className="product">
            <div className="seller">{p.seller}</div>
            <div className="pname">{p.name}</div>
            <div className="price">{vnd(p.price)}</div>
            <div className="qty">
              <button onClick={() => setCart({ ...cart, [p.id]: Math.max(0, (cart[p.id] ?? 0) - 1) })}>−</button>
              <span>{cart[p.id] ?? 0}</span>
              <button onClick={() => setCart({ ...cart, [p.id]: (cart[p.id] ?? 0) + 1 })}>+</button>
            </div>
          </div>
        ))}
      </section>
      <aside className="cart">
        <h2>Giỏ hàng</h2>
        {lines.length === 0 ? <p className="muted">Chưa có gì.</p> : <>
          <ul>{lines.map(([id, q]) => { const p = products.find((x) => x.id === id)!; return <li key={id}><span>{q} × {p.name}</span><b>{vnd(p.price * q)}</b></li>; })}</ul>
          <div className="total"><span>Tổng</span><b>{vnd(total)}</b></div>
          <p className="muted">Một lần trả, chia cho {sellers.length} người bán. Sàn giữ 5% hoa hồng mỗi phần.</p>
          <input placeholder="Tên người mua" value={buyer} onChange={(e) => setBuyer(e.target.value)} />
          <button className="primary" disabled={busy} onClick={pay}>Thanh toán {vnd(total)}</button>
          <p className="muted small">Khóa chống trùng: {key.slice(0, 8)}…</p>
        </>}
        {err && <p className="err">{err}</p>}
      </aside>
    </main>
  );
}

function Orders({ open, setOpen }: { open: string | null; setOpen: (id: string | null) => void }) {
  const [rows, setRows] = useState<Checkout[]>([]);
  useEffect(() => {
    const load = () => api<Checkout[]>("/api/checkouts?limit=60").then(setRows).catch(() => {});
    load(); const t = setInterval(load, 2000); return () => clearInterval(t);
  }, []);
  return (
    <main className="orders">
      <section>
        <h2>Đơn gần đây</h2>
        <table className="list"><tbody>
          {rows.map((r) => (
            <tr key={r.id} className={open === r.id ? "sel" : ""} onClick={() => setOpen(r.id)}>
              <td>{time(r.created_at)}</td><td>{r.buyer}</td><td className="num">{vnd(r.amount)}</td>
              <td><span className={`st ${r.status}`}>{STATUS[r.status]}</span></td>
            </tr>
          ))}
        </tbody></table>
      </section>
      {open && <OrderDetail id={open} />}
    </main>
  );
}

function OrderDetail({ id }: { id: string }) {
  const [d, setD] = useState<Detail | null>(null);
  const [msg, setMsg] = useState("");
  useEffect(() => {
    const load = () => api<Detail>(`/api/checkouts/${id}`).then(setD).catch((e) => setMsg(e.message));
    load(); const t = setInterval(load, 1500); return () => clearInterval(t);
  }, [id]);
  if (!d) return <section>{msg || "Đang tải…"}</section>;
  const refunded = d.refunds.filter((r) => r.status !== "failed").reduce((s, r) => s + r.amount, 0);
  async function refund(amount?: number) {
    try { await post(`/api/checkouts/${id}/refunds`, { amount }, `ui-${id}-${refunded}-${amount ?? "all"}`); setMsg("Đã gửi yêu cầu hoàn tiền."); }
    catch (e) { setMsg((e as Error).message); }
  }
  return (
    <section className="detail">
      <h2>{d.buyer} · {vnd(d.amount)} <span className={`st ${d.status}`}>{STATUS[d.status]}</span></h2>
      {d.failure && <p className="err">{d.failure}</p>}
      {d.status === "pending" && d.pay_url && <p><a href={d.pay_url}>Mở trang thanh toán</a></p>}
      <h3>Chia cho người bán</h3>
      <ul className="plain">{d.orders.map((o) => <li key={o.seller_id}>{o.name}: {vnd(o.amount)}</li>)}</ul>
      <h3>Những gì cổng thanh toán báo về</h3>
      {d.events.length === 0 ? <p className="muted">Chưa có.</p> :
        <table className="list"><tbody>{d.events.map((e) => (
          <tr key={e.event_id}><td>{time(e.received_at)}</td><td>{e.type}</td><td>{e.source === "poll" ? "tự hỏi lại" : "webhook"}</td><td className="muted">{e.effect}</td></tr>
        ))}</tbody></table>}
      <h3>Bút toán</h3>
      {d.ledger.length === 0 ? <p className="muted">Chưa ghi sổ.</p> : d.ledger.map((t) => <TxnView key={t.ref} t={t} />)}
      {(d.status === "succeeded" || d.status === "partially_refunded") && (
        <div className="row">
          <button onClick={() => refund(Math.round((d.amount - refunded) / 2))}>Hoàn một nửa phần còn lại</button>
          <button onClick={() => refund()}>Hoàn hết</button>
        </div>
      )}
      {msg && <p className="muted">{msg}</p>}
    </section>
  );
}

function TxnView({ t }: { t: Txn }) {
  return (
    <table className="txn">
      <caption>{t.memo} <span className="muted">· {t.ref.split(":")[0]} · {time(t.created_at)}</span></caption>
      <thead><tr><th>Tài khoản</th><th>Nợ</th><th>Có</th></tr></thead>
      <tbody>{t.entries.map((e, i) => (
        <tr key={i}><td>{acct(e.account)}</td><td className="num">{e.debit ? vnd(e.debit) : ""}</td><td className="num">{e.credit ? vnd(e.credit) : ""}</td></tr>
      ))}</tbody>
    </table>
  );
}

type LedgerView = {
  accounts: { id: string; kind: string; name: string; debit: number; credit: number; balance: number }[];
  txns: Txn[]; wallets: { seller_id: string; name: string; balance: number }[]; debit: number; credit: number;
};

function Ledger() {
  const [l, setL] = useState<LedgerView | null>(null);
  useEffect(() => {
    const load = () => api<LedgerView>("/api/ledger?limit=15").then(setL).catch(() => {});
    load(); const t = setInterval(load, 3000); return () => clearInterval(t);
  }, []);
  if (!l) return <main>Đang tải…</main>;
  const KIND: Record<string, string> = { asset: "Tài sản", liability: "Nợ phải trả", revenue: "Doanh thu", expense: "Chi phí" };
  return (
    <main className="ledger">
      <section>
        <h2>Bảng cân đối thử</h2>
        <table className="list">
          <thead><tr><th>Tài khoản</th><th>Loại</th><th>Nợ</th><th>Có</th><th>Số dư</th></tr></thead>
          <tbody>{l.accounts.map((a) => (
            <tr key={a.id}><td>{acct(a.id)}</td><td className="muted">{KIND[a.kind]}</td><td className="num">{vnd(a.debit)}</td><td className="num">{vnd(a.credit)}</td><td className="num"><b>{vnd(a.balance)}</b></td></tr>
          ))}</tbody>
          <tfoot><tr><td colSpan={2}>Tổng</td><td className="num">{vnd(l.debit)}</td><td className="num">{vnd(l.credit)}</td>
            <td className={l.debit === l.credit ? "ok" : "err"}>{l.debit === l.credit ? "cân" : "LỆCH"}</td></tr></tfoot>
        </table>
        <h2>Ví người bán</h2>
        <ul className="plain">{l.wallets.map((w) => <li key={w.seller_id}>{w.name}: <b>{vnd(w.balance)}</b></li>)}</ul>
      </section>
      <section>
        <h2>Bút toán mới nhất</h2>
        {l.txns.map((t) => <TxnView key={t.ref} t={t} />)}
      </section>
    </main>
  );
}

type Run = { id: number; day: string; started_at: string; psp_lines: number; matched: number; issues: number; payout: number | null;
  items: { id: number; kind: string; session_id: string | null; ours: number | null; theirs: number | null; note: string }[] };
const ISSUE: Record<string, string> = {
  missing_in_ledger: "Thiếu trong sổ ta", missing_at_psp: "Thiếu ở cổng TT", amount_mismatch: "Lệch số tiền",
  fee_mismatch: "Lệch phí", unknown_at_psp: "Giao dịch lạ ở cổng TT",
};

function Recon() {
  const [runs, setRuns] = useState<Run[]>([]);
  const [busy, setBusy] = useState(false);
  const load = () => api<Run[]>("/api/recon").then(setRuns).catch(() => {});
  useEffect(() => { load(); }, []);
  async function run() { setBusy(true); await post("/api/recon").catch(() => {}); await load(); setBusy(false); }
  async function noise(kind: string) { await post(`/api/lab/settlement-noise?kind=${kind}`); }
  return (
    <main className="recon">
      <section>
        <h2>Đối soát hôm nay</h2>
        <p className="muted">Tải file quyết toán của cổng thanh toán, so từng dòng với sổ của ta. Khớp hết thì ghi nhận tiền về ngân hàng.</p>
        <button className="primary" disabled={busy} onClick={run}>Chạy đối soát</button>
        <h3>Cài một lỗi vào file kế tiếp</h3>
        <div className="row">
          <button onClick={() => noise("missing")}>Bỏ sót một dòng</button>
          <button onClick={() => noise("amount")}>Sai số tiền một dòng</button>
          <button onClick={() => noise("extra")}>Thêm giao dịch lạ</button>
        </div>
      </section>
      <section>
        <h2>Các lần chạy</h2>
        {runs.map((r) => (
          <div key={r.id} className="run">
            <div><b>#{r.id}</b> ngày {r.day} · {time(r.started_at)} · {r.psp_lines} dòng, khớp {r.matched},{" "}
              <span className={r.issues ? "err" : "ok"}>{r.issues} vấn đề</span>
              {r.payout != null && <> · ghi nhận về ngân hàng {vnd(r.payout)}</>}</div>
            {r.items.map((i) => <div key={i.id} className="issue">{ISSUE[i.kind]}: {i.note} (ta {i.ours ?? "–"}, họ {i.theirs ?? "–"})</div>)}
          </div>
        ))}
      </section>
    </main>
  );
}
