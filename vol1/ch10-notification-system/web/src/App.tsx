import { useCallback, useEffect, useMemo, useState } from "react";
import { api, send, type Channel, type Detail, type InboxMsg, type Meta, type Notification, type NotifyResult,
  type Providers, type Stats, type User } from "./api";

const CH_LABEL: Record<Channel, string> = { push: "Push", sms: "SMS", email: "Email" };
const CAT_LABEL: Record<string, string> = { security: "bảo mật", transactional: "giao dịch", social: "mạng xã hội", marketing: "quảng cáo" };
const STATUS_LABEL: Record<string, string> = {
  queued: "đang chờ", scheduled: "hẹn giờ", sending: "đang gửi", retrying: "chờ thử lại", sent: "đã gửi",
  delivered: "đã tới máy", opened: "đã mở", failed: "lỗi", dead: "hết lượt thử", skipped_optout: "người dùng đã tắt",
  skipped_no_contact: "thiếu địa chỉ", rate_limited: "vượt giới hạn/giờ", duplicate: "trùng yêu cầu",
};
const STATUS_CLS: Record<string, string> = { delivered: "ok", opened: "ok", sent: "ok", failed: "no", dead: "no", retrying: "warn", rate_limited: "warn" };
const SAMPLE: Record<string, string> = { code: "482913", order: "#1042", eta: "thứ Sáu", follower: "Lan", discount: "20%" };

export default function App() {
  const [meta, setMeta] = useState<Meta | null>(null);
  const [users, setUsers] = useState<User[]>([]);
  const [stats, setStats] = useState<Stats | null>(null);
  const [prov, setProv] = useState<Providers | null>(null);
  const [rate, setRate] = useState<Record<Channel, number> | null>(null);
  const [list, setList] = useState<Notification[]>([]);
  const [filter, setFilter] = useState("");
  const [detail, setDetail] = useState<Detail | null>(null);
  const [inboxUser, setInboxUser] = useState(1);
  const [inbox, setInbox] = useState<InboxMsg[]>([]);
  const [err, setErr] = useState("");

  const refresh = useCallback(async () => {
    try {
      const [s, p, r, l, u, ib] = await Promise.all([
        api<Stats>("/api/stats"), api<Providers>("/api/providers"), api<Record<Channel, number>>("/api/send-rate"),
        api<Notification[]>(`/api/notifications?limit=40${filter ? `&status=${filter}` : ""}`),
        api<User[]>("/api/users"), api<InboxMsg[]>(`/api/inbox/${inboxUser}`),
      ]);
      setStats(s); setProv(p); setRate(r); setList(l); setUsers(u); setInbox(ib); setErr("");
    } catch (x) { setErr((x as Error).message); }
  }, [filter, inboxUser]);

  useEffect(() => { api<Meta>("/api/meta").then(setMeta).catch((x) => setErr(x.message)); }, []);
  useEffect(() => { refresh(); const t = setInterval(refresh, 1000); return () => clearInterval(t); }, [refresh]);
  useEffect(() => {
    if (!detail) return;
    const t = setInterval(() => api<Detail>(`/api/notifications/${detail.id}`).then(setDetail).catch(() => undefined), 1000);
    return () => clearInterval(t);
  }, [detail?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const act = async (fn: () => Promise<unknown>) => {
    try { await fn(); await refresh(); } catch (x) { setErr((x as Error).message); }
  };

  return (
    <div className="page">
      <h1>Chương 10 · Hệ thống thông báo</h1>
      <p className="lead">
        API nhận yêu cầu, kiểm tra cài đặt của người dùng, giới hạn tần suất và trùng lặp, rồi đưa từng tin vào hàng đợi
        theo kênh (Redis Streams). Worker gửi qua ba nhà cung cấp giả, tự thử lại khi lỗi và đẩy tin hỏng hẳn vào hàng đợi lỗi.
      </p>
      {err && <div className="card no">Lỗi: {err}</div>}

      <div className="grid2">
        {meta && <SendForm meta={meta} users={users} onSent={refresh} onError={setErr} />}
        <div className="card">
          <h2>Hàng đợi theo kênh</h2>
          <table>
            <thead><tr><th>Kênh</th><th>Chờ</th><th>Đang gửi</th><th>Hàng đợi lỗi</th><th>p50 / p95</th><th>Tự giới hạn (tin/s)</th></tr></thead>
            <tbody>
              {(["push", "sms", "email"] as Channel[]).map((c) => {
                const q = stats?.queues[c]; const lat = stats?.latency.find((x) => x.channel === c);
                return (
                  <tr key={c}>
                    <td>{CH_LABEL[c]}</td><td>{q?.waiting ?? 0}</td><td>{q?.in_flight ?? 0}</td>
                    <td className={q?.dead ? "no" : ""}>{q?.dead ?? 0}{" "}
                      {q?.dead ? <button onClick={() => act(() => send("POST", `/api/dlq/${c}/replay`))}>Gửi lại</button> : null}</td>
                    <td className="small">{lat ? `${lat.p50_ms} / ${lat.p95_ms} ms` : "—"}</td>
                    <td><NumInput value={rate?.[c] ?? 0} onSet={(v) => act(() => send("POST", "/api/send-rate", { [c]: v }))} /></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className="muted small">
            Hẹn giờ và chờ thử lại: {stats?.delayed ?? 0} tin. "Tự giới hạn" là tốc độ gửi tối đa mà mọi worker cùng tuân theo
            (0 = không giới hạn), để không bị nhà cung cấp trả 429.
          </p>
          <h3>Nhà cung cấp giả</h3>
          <table>
            <thead><tr><th>Kênh</th><th>Tỉ lệ lỗi</th><th>Độ trễ ms</th><th>Giới hạn/s</th><th>Sập</th><th>Nhận · 503 · 429 · 4xx · trùng</th></tr></thead>
            <tbody>
              {prov && (["push", "sms", "email"] as Channel[]).map((c) => {
                const cfg = prov.config[c]; const s = prov.stats[c];
                const set = (patch: object) => act(() => send("POST", "/api/providers", { [c]: { ...cfg, ...patch } }));
                return (
                  <tr key={c}>
                    <td>{CH_LABEL[c]}</td>
                    <td><select value={cfg.fail_rate} onChange={(e) => set({ fail_rate: Number(e.target.value) })}>
                      {[0, 0.1, 0.3, 0.5, 0.8].map((v) => <option key={v} value={v}>{v * 100}%</option>)}</select></td>
                    <td><NumInput value={cfg.latency_ms} onSet={(v) => set({ latency_ms: v })} /></td>
                    <td><NumInput value={cfg.rate_per_s} onSet={(v) => set({ rate_per_s: v })} /></td>
                    <td><input type="checkbox" checked={cfg.down} onChange={(e) => set({ down: e.target.checked })} /></td>
                    <td className="small">{s.accepted} · {s.failed_503} · {s.throttled_429} · {s.rejected_4xx} · {s.duplicates_ignored}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <div className="controls" style={{ marginTop: 10 }}>
            <button onClick={() => confirm("Xoá mọi thông báo, hàng đợi và hộp thư giả?") && act(() => send("POST", "/api/reset"))}>Xoá hết</button>
          </div>
        </div>
      </div>

      <div className="card">
        <h2>Người dùng và cài đặt thông báo</h2>
        <table>
          <thead>
            <tr><th>Người dùng</th><th>Địa chỉ</th>
              {meta?.channels.map((c) => <th key={c}>{CH_LABEL[c]}</th>)}</tr>
          </thead>
          <tbody>
            {users.map((u) => (
              <tr key={u.id}>
                <td>{u.name} <span className="muted small">({u.locale})</span></td>
                <td className="small">
                  {u.devices.map((d) => <div key={d.id} className={d.active ? "" : "no"}><code>{d.token}</code>{d.active ? "" : " · đã tắt"}</div>)}
                  <div>{u.phone ?? <span className="muted">không có số điện thoại</span>}</div>
                  <div>{u.email}</div>
                </td>
                {meta?.channels.map((c) => (
                  <td key={c} className="small">
                    {meta.categories.map((cat) => {
                      const on = u.prefs[`${c}:${cat}`] ?? true;
                      return (
                        <label key={cat} className="pref">
                          <input type="checkbox" checked={on} disabled={cat === "security"}
                            onChange={(e) => act(() => send("PUT", `/api/users/${u.id}/prefs`, { channel: c, category: cat, enabled: e.target.checked }))} />
                          {CAT_LABEL[cat]}
                        </label>
                      );
                    })}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        <p className="muted small">Thông báo bảo mật (mã đăng nhập) luôn được gửi, không tắt được.</p>
      </div>

      <div className="grid2">
        <div className="card">
          <h2>Thông báo gần đây</h2>
          <div className="controls" style={{ marginBottom: 8 }}>
            <label>Lọc
              <select value={filter} onChange={(e) => setFilter(e.target.value)}>
                <option value="">tất cả</option>
                {Object.keys(STATUS_LABEL).filter((s) => s !== "duplicate").map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
              </select>
            </label>
            <Summary stats={stats} />
          </div>
          <div className="feed">
            <table>
              <thead><tr><th>#</th><th>Người nhận</th><th>Kênh</th><th>Sự kiện</th><th>Trạng thái</th><th>Lần</th></tr></thead>
              <tbody>
                {list.map((n) => (
                  <tr key={n.id} className="click" onClick={() => api<Detail>(`/api/notifications/${n.id}`).then(setDetail)}>
                    <td>{n.id}</td><td>{n.user_name}</td><td>{CH_LABEL[n.channel]}</td><td className="small">{n.event}</td>
                    <td className={STATUS_CLS[n.status] ?? ""}>{STATUS_LABEL[n.status] ?? n.status}</td><td>{n.attempts}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
        <div className="card">
          {detail ? (
            <>
              <h2>Thông báo #{detail.id} <button onClick={() => setDetail(null)}>Đóng</button></h2>
              <p className="small"><b>{detail.title}</b>{detail.title && <br />}{detail.body}</p>
              <p className="small muted">Tới <code>{detail.recipient ?? "—"}</code> · {CH_LABEL[detail.channel]} · {CAT_LABEL[detail.category]}</p>
              {(detail.status === "sent" || detail.status === "delivered") &&
                <button onClick={() => act(async () => { await send("POST", `/api/track/open/${detail.id}`); setDetail(await api<Detail>(`/api/notifications/${detail.id}`)); })}>
                  Giả lập người dùng mở</button>}
              <table style={{ marginTop: 8 }}>
                <thead><tr><th>Lúc</th><th>Trạng thái</th><th>Chi tiết</th></tr></thead>
                <tbody>
                  {detail.events.map((e, i) => (
                    <tr key={i}><td className="small">{new Date(e.at).toLocaleTimeString("vi-VN", { hour12: false })}.{String(new Date(e.at).getMilliseconds()).padStart(3, "0")}</td>
                      <td className={STATUS_CLS[e.status] ?? ""}>{STATUS_LABEL[e.status] ?? e.status}</td><td className="small">{e.detail ?? ""}</td></tr>
                  ))}
                </tbody>
              </table>
            </>
          ) : (
            <>
              <h2>Hộp thư giả</h2>
              <div className="controls" style={{ marginBottom: 8 }}>
                <label>Của
                  <select value={inboxUser} onChange={(e) => setInboxUser(Number(e.target.value))}>
                    {users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
                  </select>
                </label>
                <span className="muted small">Bấm một dòng bên trái để xem dòng thời gian của tin đó.</span>
              </div>
              <div className="feed">
                {inbox.length === 0 && <p className="muted">Chưa nhận gì.</p>}
                {[...inbox].reverse().map((m) => (
                  <div key={m.id} className="msg">
                    <div className="small muted">{CH_LABEL[m.channel]} · <code>{m.to}</code> · {new Date(m.at).toLocaleTimeString("vi-VN", { hour12: false })}</div>
                    {m.title && <b>{m.title}</b>}
                    <div className="small" style={{ whiteSpace: "pre-wrap" }}>{m.body}</div>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function SendForm({ meta, users, onSent, onError }: { meta: Meta; users: User[]; onSent: () => void; onError: (s: string) => void }) {
  const [event, setEvent] = useState("order_shipped");
  const def = meta.events[event];
  const [picked, setPicked] = useState<number[]>([1]);
  const [chans, setChans] = useState<Channel[]>(def.channels);
  const [data, setData] = useState<Record<string, string>>(SAMPLE);
  const [key, setKey] = useState("");
  const [delay, setDelay] = useState(0);
  const [result, setResult] = useState<NotifyResult | null>(null);
  useEffect(() => setChans(meta.events[event].channels), [event, meta]);

  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const r of result?.results ?? []) c[r.outcome] = (c[r.outcome] ?? 0) + 1;
    return c;
  }, [result]);

  const go = async (times = 1) => {
    try {
      let last: NotifyResult | null = null;
      for (let i = 0; i < times; i++) {
        last = await send<NotifyResult>("POST", "/api/notify", {
          event, user_ids: picked, channels: chans, data, idempotency_key: key || undefined, send_in_s: delay,
        });
      }
      setResult(last); onSent();
    } catch (x) { onError((x as Error).message); }
  };

  return (
    <div className="card">
      <h2>Gửi thông báo</h2>
      <div className="controls">
        <label>Sự kiện
          <select value={event} onChange={(e) => setEvent(e.target.value)}>
            {Object.entries(meta.events).map(([k, v]) => <option key={k} value={k}>{k} ({CAT_LABEL[v.category]})</option>)}
          </select>
        </label>
        {def.channels.map((c) => (
          <label key={c}><input type="checkbox" checked={chans.includes(c)}
            onChange={(e) => setChans(e.target.checked ? [...chans, c] : chans.filter((x) => x !== c))} />{CH_LABEL[c]}</label>
        ))}
      </div>
      <div className="controls" style={{ marginTop: 8 }}>
        <span className="small muted">Tới:</span>
        {users.map((u) => (
          <label key={u.id}><input type="checkbox" checked={picked.includes(u.id)}
            onChange={(e) => setPicked(e.target.checked ? [...picked, u.id] : picked.filter((x) => x !== u.id))} />{u.name}</label>
        ))}
        <button onClick={() => setPicked(users.map((u) => u.id))}>Tất cả</button>
      </div>
      <div className="controls" style={{ marginTop: 8 }}>
        {def.vars.map((v) => (
          <label key={v}>{v}<input value={data[v] ?? ""} onChange={(e) => setData({ ...data, [v]: e.target.value })} style={{ width: 110 }} /></label>
        ))}
      </div>
      <div className="controls" style={{ marginTop: 8 }}>
        <label>Khoá chống trùng<input value={key} onChange={(e) => setKey(e.target.value)} placeholder="để trống = không chống trùng" style={{ width: 200 }} /></label>
        <button onClick={() => setKey(`req-${Date.now().toString(36)}`)}>Tạo khoá</button>
        <label>Gửi sau (s)<input type="number" min={0} value={delay} onChange={(e) => setDelay(Number(e.target.value))} style={{ width: 70 }} /></label>
      </div>
      <div className="controls" style={{ marginTop: 10 }}>
        <button className="primary" disabled={!picked.length || !chans.length} onClick={() => go()}>Gửi</button>
        <button disabled={!picked.length || !chans.length} onClick={() => go(10)}>Gửi 10 lần</button>
      </div>
      {result && (
        <p className="small" style={{ marginTop: 10 }}>
          {Object.entries(counts).map(([k, v]) => <span key={k} className={`tag ${STATUS_CLS[k] ?? ""}`}>{STATUS_LABEL[k] ?? k}: {v}</span>)}
        </p>
      )}
      <p className="muted small">
        Giới hạn mỗi giờ cho một người trên một kênh: {Object.entries(meta.caps_per_hour).map(([k, v]) => `${CAT_LABEL[k]} ${v}`).join(", ")}.
        Bảo mật và giao dịch không bị giới hạn.
      </p>
    </div>
  );
}

function Summary({ stats }: { stats: Stats | null }) {
  const t: Record<string, number> = {};
  for (const r of stats?.by_status ?? []) t[r.status] = (t[r.status] ?? 0) + r.n;
  return <span className="small">{Object.entries(t).map(([k, v]) => <span key={k} className={`tag ${STATUS_CLS[k] ?? ""}`}>{STATUS_LABEL[k] ?? k}: {v}</span>)}</span>;
}

function NumInput({ value, onSet }: { value: number; onSet: (v: number) => void }) {
  const [v, setV] = useState(String(value));
  useEffect(() => setV(String(value)), [value]);
  return <input type="number" min={0} value={v} style={{ width: 70 }} onChange={(e) => setV(e.target.value)}
    onBlur={() => v !== "" && Number(v) !== value && onSet(Number(v))} />;
}
