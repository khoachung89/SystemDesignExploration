// One chat client: login, discovery, a WebSocket with automatic reconnect,
// and local state for conversations and messages.
import { useCallback, useEffect, useRef, useState } from "react";
import { api, Conv, Msg, wsUrl } from "./api";
import { Outbox } from "./outbox";

export type ConnState = "connecting" | "open" | "reconnecting" | "closed";
export type LogLine = { at: number; text: string };

type Pending = { cid: string; text: string; ts: number };

export function useChat(userId: number) {
  const [token, setToken] = useState<string>("");
  const [server, setServer] = useState<string>("");
  const [state, setState] = useState<ConnState>("connecting");
  const [convs, setConvs] = useState<Conv[]>([]);
  const [messages, setMessages] = useState<Record<number, Msg[]>>({});
  const [pending, setPending] = useState<Record<number, Pending[]>>({});
  const [typing, setTyping] = useState<Record<number, Record<number, number>>>({});
  const [presence, setPresence] = useState<Record<number, { online: boolean; last_seen: number | null }>>({});
  const [log, setLog] = useState<LogLine[]>([]);
  const ws = useRef<WebSocket | null>(null);
  const alive = useRef(true);
  const tokenRef = useRef("");
  const lastSeq = useRef<Record<number, number>>({});
  const outbox = useRef(new Outbox());

  const note = useCallback((text: string) => setLog((l) => [{ at: Date.now(), text }, ...l].slice(0, 40)), []);

  const addMessages = useCallback((conv: number, list: Msg[]) => {
    if (!list.length) return;
    setMessages((m) => {
      const byseq = new Map((m[conv] ?? []).map((x) => [x.seq, x]));
      for (const x of list) byseq.set(x.seq, x);
      const merged = [...byseq.values()].sort((a, b) => a.seq - b.seq);
      lastSeq.current[conv] = merged[merged.length - 1].seq;
      return { ...m, [conv]: merged };
    });
    const cids = new Set(list.map((x) => x.cid));
    setPending((p) => ({ ...p, [conv]: (p[conv] ?? []).filter((x) => !cids.has(x.cid)) }));
  }, []);

  const refreshConvs = useCallback(async () => {
    if (!tokenRef.current) return;
    setConvs(await api.conversations(tokenRef.current));
  }, []);

  // After a (re)connect, fetch whatever arrived while we were away, using the
  // last sequence number we have for each conversation we already opened.
  const catchUp = useCallback(async () => {
    const t = tokenRef.current;
    let total = 0;
    for (const [conv, seq] of Object.entries(lastSeq.current)) {
      const missed = await api.messages(t, Number(conv), { after: seq, limit: 200 });
      total += missed.length;
      addMessages(Number(conv), missed);
    }
    if (total) note(`lấy bù ${total} tin bị lỡ khi mất kết nối`);
    await refreshConvs();
  }, [addMessages, note, refreshConvs]);

  const send = useCallback((conv: number, text: string) => {
    const cid = `${userId}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setPending((p) => ({ ...p, [conv]: [...(p[conv] ?? []), { cid, text, ts: Date.now() }] }));
    const frame = { conv, cid, text };
    outbox.current.add(frame); // kept until the ack: sending is not the same as arriving
    if (ws.current?.readyState === WebSocket.OPEN) ws.current.send(JSON.stringify({ t: "send", ...frame }));
  }, [userId]);

  const raw = useCallback((obj: unknown) => {
    if (ws.current?.readyState === WebSocket.OPEN) ws.current.send(JSON.stringify(obj));
  }, []);

  const loadHistory = useCallback(async (conv: number) => {
    const have = lastSeq.current[conv];
    const list = await api.messages(tokenRef.current, conv, have ? { after: have } : { limit: 50 });
    if (have === undefined && !list.length) lastSeq.current[conv] = 0;
    addMessages(conv, list);
  }, [addMessages]);

  const markRead = useCallback((conv: number, seq: number) => {
    raw({ t: "read", conv, seq });
    setConvs((cs) => cs.map((c) => (c.id === conv ? { ...c, last_read_seq: Math.max(c.last_read_seq, seq), unread: Math.max(0, c.last_seq - seq) } : c)));
  }, [raw]);

  useEffect(() => {
    alive.current = true;
    let retry = 0;
    let pingTimer: number | undefined;

    async function connect() {
      if (!alive.current) return;
      setState(retry ? "reconnecting" : "connecting");
      try {
        if (!tokenRef.current) {
          const r = await api.login(userId);
          tokenRef.current = r.token;
          setToken(r.token);
        }
        const d = await api.connect(tokenRef.current);
        setServer(d.server);
        const sock = new WebSocket(wsUrl(d.ws_path, tokenRef.current));
        ws.current = sock;
        sock.onopen = () => {
          retry = 0;
          setState("open");
          note(`đã kết nối tới ${d.server}`);
          for (const f of outbox.current.all()) sock.send(JSON.stringify({ t: "send", ...f }));
          void catchUp();
          pingTimer = window.setInterval(() => sock.readyState === WebSocket.OPEN && sock.send('{"t":"ping"}'), 10000);
        };
        sock.onmessage = (e) => handle(JSON.parse(e.data));
        sock.onclose = (e) => {
          window.clearInterval(pingTimer);
          if (!alive.current) return;
          note(e.code === 1012 ? `${d.server} đang tắt (mã 1012), chuyển sang server khác` : `mất kết nối (mã ${e.code})`);
          schedule();
        };
      } catch (err) {
        note(`không kết nối được: ${String(err)}`);
        schedule();
      }
    }

    function schedule() {
      setState("reconnecting");
      // back off 0.3s, 0.6s, 1.2s ... up to 5s, with jitter so clients don't all retry together
      const wait = Math.min(5000, 300 * 2 ** retry++) * (0.7 + Math.random() * 0.6);
      window.setTimeout(connect, wait);
    }

    function handle(m: any) {
      switch (m.t) {
        case "msg":
          addMessages(m.conv, [m]);
          setConvs((cs) => {
            const found = cs.find((c) => c.id === m.conv);
            if (!found) {
              void refreshConvs();
              return cs;
            }
            const mine = m.sender === userId;
            const updated = {
              ...found,
              last_seq: Math.max(found.last_seq, m.seq),
              last_body: m.text,
              unread: mine ? found.unread : found.unread + 1,
              last_read_seq: mine ? Math.max(found.last_read_seq, m.seq) : found.last_read_seq,
            };
            return [updated, ...cs.filter((c) => c.id !== m.conv)];
          });
          setTyping((t) => {
            const conv = { ...(t[m.conv] ?? {}) };
            delete conv[m.sender];
            return { ...t, [m.conv]: conv };
          });
          break;
        case "ack":
          outbox.current.done(m.cid);
          if (m.duplicate) note(`server nhận ra tin ${m.cid.slice(-5)} bị gửi lại, không lưu thêm`);
          break;
        case "typing":
          setTyping((t) => ({ ...t, [m.conv]: { ...(t[m.conv] ?? {}), [m.uid]: Date.now() } }));
          break;
        case "read":
          setConvs((cs) => cs.map((c) => (c.id === m.conv ? { ...c, reads: { ...c.reads, [m.uid]: m.seq } } : c)));
          break;
        case "presence":
          setPresence((p) => ({ ...p, [m.uid]: { online: m.online, last_seen: m.last_seen } }));
          break;
        case "error":
          note(`lỗi: ${m.message}`);
          break;
      }
    }

    void connect();
    return () => {
      alive.current = false;
      window.clearInterval(pingTimer);
      ws.current?.close();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId]);

  // drop typing marks after 3 seconds of silence
  useEffect(() => {
    const id = window.setInterval(() => {
      const cutoff = Date.now() - 3000;
      setTyping((t) => {
        let changed = false;
        const out: typeof t = {};
        for (const [conv, who] of Object.entries(t)) {
          const keep = Object.fromEntries(Object.entries(who).filter(([, at]) => at > cutoff));
          if (Object.keys(keep).length !== Object.keys(who).length) changed = true;
          out[Number(conv)] = keep;
        }
        return changed ? out : t;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, []);

  const dropConnection = useCallback(() => ws.current?.close(4000, "dropped from UI"), []);

  return { token, server, state, convs, messages, pending, typing, presence, log, send, raw, loadHistory, markRead, refreshConvs, dropConnection };
}
