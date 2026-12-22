import { useCallback, useEffect, useState } from "react";
import { api, post, newKey, vnd, time, STATE, KIND, STEP, SHARD_COLORS, type Account, type Lag, type Transfer, type Ev, type History } from "./api";
import Lab from "./Lab";

type Tab = "vi" | "chuyen" | "nhatky" | "lab";

function ShardTag({ n }: { n: number }) {
  return <span className="shard" style={{ background: SHARD_COLORS[n % SHARD_COLORS.length] }}>shard {n}</span>;
}

function LagBar({ lag }: { lag: Lag[] }) {
  const behind = lag.reduce((s, l) => s + (l.behind ?? 0), 0);
  return (
    <p className="muted small">
      Bảng đọc {behind === 0 ? "đã theo kịp nhật ký" : `đang trễ ${behind} sự kiện`}
      {lag.map((l) => <span key={l.shard}> · shard {l.shard}: {l.projected}/{l.head ?? "?"}</span>)}
    </p>
  );
}

function Wallets({ onOpen }: { onOpen: (a: string) => void }) {
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [lag, setLag] = useState<Lag[]>([]);
  const [owner, setOwner] = useState("");
  const [msg, setMsg] = useState("");
  const [form, setForm] = useState({ from: "", to: "", amount: "50000" });
  const [key, setKey] = useState(newKey());
  const [last, setLast] = useState<Transfer | null>(null);

  const load = useCallback(async () => {
    const d = await api<{ accounts: Account[]; lag: Lag[] }>("/api/accounts");
    setAccounts(d.accounts); setLag(d.lag);
  }, []);
  useEffect(() => { load().catch((e) => setMsg(String(e))); const t = setInterval(() => load().catch(() => {}), 1500); return () => clearInterval(t); }, [load]);

  const act = async (f: () => Promise<unknown>, ok: string) => {
    try { await f(); setMsg(ok); await load(); } catch (e) { setMsg(`Lỗi: ${(e as Error).message}`); }
  };

  const send = async () => {
    try {
      const t = await post<Transfer>("/api/transfers", { from: form.from, to: form.to, amount: Number(form.amount) }, key);
      setLast(t); setMsg(""); await load();
    } catch (e) { setMsg(`Lỗi: ${(e as Error).message}`); }
  };

  return (
    <div className="grid2">
      <section className="card">
        <h2>Các ví</h2>
        <LagBar lag={lag} />
        <table>
          <thead><tr><th>Ví</th><th>Chủ</th><th>Shard</th><th className="num">Số dư</th><th></th></tr></thead>
          <tbody>
            {accounts.map((a) => (
              <tr key={a.account} className={a.frozen ? "frozen" : ""}>
                <td><button className="link" onClick={() => onOpen(a.account)}>{a.account}</button></td>
                <td>{a.owner}{a.frozen && " 🔒"}</td>
                <td><ShardTag n={a.shard} /></td>
                <td className="num">{vnd(a.balance)}</td>
                <td className="actions">
                  <button onClick={() => act(() => post(`/api/accounts/${a.account}/deposit`, { amount: 100000 }, newKey()), `Đã nạp 100.000 ₫ vào ${a.account}`)}>+100k</button>
                  <button onClick={() => act(() => post(`/api/accounts/${a.account}/freeze`, { frozen: !a.frozen }), a.frozen ? "Đã mở khóa" : "Đã khóa ví")}>{a.frozen ? "Mở khóa" : "Khóa"}</button>
                </td>
              </tr>
            ))}
            {accounts.length === 0 && <tr><td colSpan={5} className="muted">Chưa có ví. Mở một ví, hoặc tạo ví mẫu ở tab Thí nghiệm.</td></tr>}
          </tbody>
        </table>
        <div className="row">
          <input placeholder="Tên chủ ví" value={owner} onChange={(e) => setOwner(e.target.value)} />
          <button className="primary" disabled={!owner.trim()} onClick={() => act(async () => { await post("/api/accounts", { owner }, newKey()); setOwner(""); }, "Đã mở ví")}>Mở ví</button>
        </div>
        {msg && <p className="msg">{msg}</p>}
      </section>

      <section className="card">
        <h2>Chuyển tiền</h2>
        <label>Từ ví<select value={form.from} onChange={(e) => setForm({ ...form, from: e.target.value })}>
          <option value="">chọn ví</option>
          {accounts.map((a) => <option key={a.account} value={a.account}>{a.account} · {a.owner} (shard {a.shard})</option>)}
        </select></label>
        <label>Tới ví<select value={form.to} onChange={(e) => setForm({ ...form, to: e.target.value })}>
          <option value="">chọn ví</option>
          {accounts.map((a) => <option key={a.account} value={a.account}>{a.account} · {a.owner} (shard {a.shard})</option>)}
        </select></label>
        <label>Số tiền (₫)<input type="number" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} /></label>
        <p className="muted small">Khóa chống trùng: <code>{key.slice(0, 8)}…</code>. Bấm "Gửi" nhiều lần vẫn chỉ ra một lần chuyển.</p>
        <div className="row">
          <button className="primary" disabled={!form.from || !form.to} onClick={send}>Gửi</button>
          <button onClick={() => { setKey(newKey()); setLast(null); }}>Lần chuyển mới</button>
        </div>
        {last && <TransferCard t={last} />}
      </section>
    </div>
  );
}

function TransferCard({ t }: { t: Transfer }) {
  return (
    <div className={`transfer st-${t.state}`}>
      <div className="row between">
        <b>{t.from} → {t.to}</b><span>{vnd(t.amount)}</span>
      </div>
      <div className="small">{t.kind === "local" ? "Cùng shard: một sự kiện" : "Khác shard: saga"} · <b>{STATE[t.state] ?? t.state}</b>{t.reason && ` (${t.reason})`}{t.ms != null && ` · ${t.ms.toFixed(1)} ms`}</div>
      <ol className="steps">
        {t.steps.map((s, i) => (
          <li key={i} className={`o-${s.outcome}`}>{STEP[s.step] ?? s.step}: {s.outcome === "applied" ? "đã ghi" : s.outcome === "duplicate" ? "đã có từ trước (bỏ qua)" : s.outcome === "rejected" ? `bị từ chối: ${s.reason}` : `lỗi, sẽ thử lại: ${s.reason}`}</li>
        ))}
      </ol>
    </div>
  );
}

function Transfers() {
  const [list, setList] = useState<Transfer[]>([]);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [filter, setFilter] = useState("");
  useEffect(() => {
    const load = () => api<{ transfers: Transfer[]; counts: Record<string, number> }>(`/api/transfers?state=${filter}`).then((d) => { setList(d.transfers); setCounts(d.counts); }).catch(() => {});
    load(); const t = setInterval(load, 1500); return () => clearInterval(t);
  }, [filter]);
  return (
    <section className="card">
      <h2>Các lần chuyển gần đây</h2>
      <div className="row wrap">
        {["", "open", "done", "refunded", "failed"].map((f) => (
          <button key={f} className={filter === f ? "on" : ""} onClick={() => setFilter(f)}>
            {f === "" ? "Tất cả" : f === "open" ? `Đang dở (${(counts.started ?? 0) + (counts.debited ?? 0) + (counts.refunding ?? 0)})` : `${STATE[f]} (${counts[f] ?? 0})`}
          </button>
        ))}
      </div>
      <div className="cards">{list.map((t) => <TransferCard key={t.id} t={t} />)}</div>
      {list.length === 0 && <p className="muted">Chưa có lần chuyển nào.</p>}
    </section>
  );
}

function Journal({ account, setAccount }: { account: string; setAccount: (a: string) => void }) {
  const [shard, setShard] = useState(0);
  const [events, setEvents] = useState<Ev[]>([]);
  const [detail, setDetail] = useState<{ live: { balance: number; seq: number; shard: number; owner: string }; history: History[] } | null>(null);
  const [at, setAt] = useState<number | null>(null);
  const [past, setPast] = useState<{ balance: number; seq: number } | null>(null);
  const [err, setErr] = useState("");

  useEffect(() => {
    const q = account ? `&account=${account}` : "";
    const s = detail && account ? detail.live.shard : shard;
    api<Ev[]>(`/api/events?shard=${s}${q}`).then(setEvents).catch((e) => setErr(String(e)));
  }, [shard, account, detail]);

  useEffect(() => {
    setAt(null); setPast(null); setDetail(null);
    if (account) api<typeof detail>(`/api/accounts/${account}`).then(setDetail).catch((e) => setErr(String(e)));
  }, [account]);

  useEffect(() => {
    if (!account || at == null) { setPast(null); return; }
    api<{ balance: number; seq: number }>(`/api/accounts/${account}?at=${at}`).then((d) => setPast((d as unknown as { live: { balance: number; seq: number } }).live)).catch(() => setPast(null));
  }, [account, at]);

  const seqs = events.map((e) => e.seq).sort((a, b) => a - b);
  return (
    <div className="grid2">
      <section className="card">
        <h2>Nhật ký sự kiện</h2>
        <p className="muted small">Mỗi shard có nhật ký riêng, chỉ ghi thêm. Số dư là kết quả cộng dồn các dòng này.</p>
        <div className="row wrap">
          {!account && [0, 1, 2].map((n) => <button key={n} className={shard === n ? "on" : ""} onClick={() => setShard(n)}>shard {n}</button>)}
          <input placeholder="Lọc theo ví, ví dụ TG-123456" value={account} onChange={(e) => setAccount(e.target.value.trim())} />
          {account && <button onClick={() => setAccount("")}>Bỏ lọc</button>}
        </div>
        <table className="events">
          <thead><tr><th>#</th><th>Sự kiện</th><th>Chi tiết</th><th>Lúc</th></tr></thead>
          <tbody>
            {events.map((e) => (
              <tr key={`${e.shard}-${e.seq}`} className={at != null && e.seq > at ? "future" : ""}>
                <td>{e.seq}</td>
                <td>{KIND[e.kind] ?? e.kind}</td>
                <td className="small mono">{Object.entries(e.body).filter(([k]) => k !== "type").map(([k, v]) => `${k}=${v}`).join(" ")}</td>
                <td className="small">{time(e.at)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {err && <p className="msg">{err}</p>}
      </section>

      <section className="card">
        <h2>Du hành thời gian</h2>
        {!account && <p className="muted">Chọn một ví (lọc ở bên trái, hoặc bấm số ví ở tab Ví) để xem số dư của nó tại bất kỳ sự kiện nào.</p>}
        {account && detail && (
          <>
            <p><b>{account}</b> · {detail.live.owner} · <ShardTag n={detail.live.shard} /></p>
            <p>Số dư bây giờ: <b>{vnd(detail.live.balance)}</b> (sau sự kiện #{detail.live.seq} của shard)</p>
            {seqs.length > 0 && (
              <>
                <label>Dựng lại tới sự kiện #{at ?? "…"}
                  <input type="range" min={0} max={seqs.length - 1} value={at == null ? seqs.length - 1 : Math.max(0, seqs.indexOf(at))}
                    onChange={(e) => setAt(seqs[Number(e.target.value)])} />
                </label>
                {past && <p>Tại #{at}: <b>{vnd(past.balance)}</b>. Gateway nhờ shard phát lại nhật ký từ đầu tới #{at}, không dùng bản chụp.</p>}
              </>
            )}
            <h3>Lịch sử (từ bảng đọc)</h3>
            <table>
              <thead><tr><th>Sự kiện</th><th className="num">Thay đổi</th><th className="num">Sau đó</th></tr></thead>
              <tbody>
                {detail.history.map((h) => (
                  <tr key={`${h.shard}-${h.seq}`}>
                    <td>{KIND[h.kind] ?? h.kind} <span className="muted small">#{h.seq}</span></td>
                    <td className={`num ${h.delta < 0 ? "neg" : "pos"}`}>{h.delta === 0 ? "" : vnd(h.delta)}</td>
                    <td className="num">{vnd(h.balance_after)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
      </section>
    </div>
  );
}

export default function App() {
  const [tab, setTab] = useState<Tab>("vi");
  const [account, setAccount] = useState("");
  const tabs: [Tab, string][] = [["vi", "Ví"], ["chuyen", "Lần chuyển"], ["nhatky", "Nhật ký"], ["lab", "Thí nghiệm"]];
  return (
    <>
      <header>
        <div className="brand"><span className="logo">◐</span> Túi Gọn <span className="muted small">ví điện tử · event sourcing · 3 shard</span></div>
        <nav>{tabs.map(([k, v]) => <button key={k} className={tab === k ? "on" : ""} onClick={() => setTab(k)}>{v}</button>)}</nav>
      </header>
      <main>
        {tab === "vi" && <Wallets onOpen={(a) => { setAccount(a); setTab("nhatky"); }} />}
        {tab === "chuyen" && <Transfers />}
        {tab === "nhatky" && <Journal account={account} setAccount={setAccount} />}
        {tab === "lab" && <Lab />}
      </main>
    </>
  );
}
