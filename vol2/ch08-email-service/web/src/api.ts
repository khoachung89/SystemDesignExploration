export type Thread = {
  thread_id: number; last_at: string; count: number; unread: number; starred: boolean;
  has_attachment: boolean; subject: string; snippet: string; from_name: string; from_addr: string; spam_score: number;
};
export type Att = { idx: number; filename: string; content_type: string; size: number };
export type Msg = {
  id: number; folder: string; from_addr: string; from_name: string; to: string[]; cc: string[];
  subject: string; body: string; sent_at: string; was_read: boolean; spam_score: number; spam_why: string;
  message_id: string; attachments: Att[];
};
export type Folder = { folder: string; total: number; unread: number };

let token = localStorage.getItem("othu.token") ?? "";
export const getToken = () => token;
export const setToken = (t: string) => { token = t; t ? localStorage.setItem("othu.token", t) : localStorage.removeItem("othu.token"); };

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = { ...(init.headers as Record<string, string>) };
  if (token) headers.authorization = `Bearer ${token}`;
  if (init.body && typeof init.body === "string") headers["content-type"] = "application/json";
  const res = await fetch(path, { ...init, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(typeof data.detail === "string" ? data.detail : `${res.status} ${res.statusText}`);
  return data as T;
}

export const post = <T,>(path: string, body: unknown = {}) => api<T>(path, { method: "POST", body: JSON.stringify(body) });

export async function download(id: number, a: Att) {
  const res = await fetch(`/api/attachments/${id}/${a.idx}`, { headers: { authorization: `Bearer ${token}` } });
  const url = URL.createObjectURL(await res.blob());
  const link = Object.assign(document.createElement("a"), { href: url, download: a.filename });
  link.click();
  URL.revokeObjectURL(url);
}

export const kb = (n: number) => (n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
export const when = (iso: string) => {
  const d = new Date(iso);
  return d.toDateString() === new Date().toDateString()
    ? d.toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit" })
    : d.toLocaleDateString("vi-VN", { day: "2-digit", month: "2-digit" });
};
