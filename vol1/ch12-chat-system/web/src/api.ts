// Small typed wrappers around the chat server's HTTP API.

export type User = { id: number; name: string; color: string; online: boolean; last_seen: number | null };
export type Conv = {
  id: number;
  kind: "direct" | "group";
  name: string | null;
  last_seq: number;
  last_read_seq: number;
  unread: number;
  member_count: number;
  members: number[];
  reads: Record<string, number>;
  last_body: string | null;
};
export type Msg = { conv: number; seq: number; sender: number; text: string; cid: string; ts: number };
export type ServerInfo = { id: string; alive: boolean; sockets: number; users: number; delivered: number; ts: number };
export type Stats = {
  servers: ServerInfo[];
  counters: Record<string, number>;
  online_users: number;
  answered_by: string;
};

async function call<T>(path: string, init: RequestInit = {}, token?: string): Promise<T> {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (token) headers.authorization = `Bearer ${token}`;
  const r = await fetch(path, { ...init, headers });
  if (!r.ok) throw new Error(`${r.status} ${await r.text()}`);
  return r.json() as Promise<T>;
}

export const api = {
  login: (userId: number) =>
    call<{ token: string; user: { id: number; name: string } }>("/api/login", {
      method: "POST",
      body: JSON.stringify({ user_id: userId }),
    }),
  users: (token: string) => call<User[]>("/api/users", {}, token),
  connect: (token: string) => call<{ server: string; ws_path: string; load: number }>("/api/connect", {}, token),
  conversations: (token: string) => call<Conv[]>("/api/conversations", {}, token),
  messages: (token: string, conv: number, q: { after?: number; before?: number; limit?: number }) => {
    const p = new URLSearchParams({ conv: String(conv) });
    for (const [k, v] of Object.entries(q)) if (v !== undefined) p.set(k, String(v));
    return call<Msg[]>(`/api/messages?${p}`, {}, token);
  },
  stats: () => call<Stats>("/api/stats"),
  reset: () => call<{ ok: boolean }>("/api/reset", { method: "POST" }),
};

export function wsUrl(path: string, token: string) {
  const proto = location.protocol === "https:" ? "wss" : "ws";
  return `${proto}://${location.host}${path}?token=${encodeURIComponent(token)}`;
}

export function convTitle(c: Conv, me: number, users: Map<number, User>) {
  if (c.name) return c.name;
  const other = c.members.find((m) => m !== me);
  return other ? users.get(other)?.name ?? `#${other}` : `#${c.id}`;
}

export function time(ts: number) {
  return new Date(ts).toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}
