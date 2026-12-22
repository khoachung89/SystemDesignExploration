// The demo key is public on purpose; a real deployment would sign requests per user.
const KEY = "hamchua-demo";

export type Bucket = { name: string; versioning: boolean; durability: "replica3" | "ec4+2"; objects: number; bytes: number; versions: number };
export type Obj = { key: string; size: number; etag: string; content_type: string; created_at: string; version_id: string };
export type Listing = { objects: Obj[]; common_prefixes: string[]; next_after: string | null };
export type Version = { version_id: string; is_latest: boolean; delete_marker: boolean; size: number; etag: string; created_at: string };

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = { "x-access-key": KEY, ...(init.headers as Record<string, string>) };
  if (typeof init.body === "string") headers["content-type"] = "application/json";
  const res = await fetch(path, { ...init, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? `${res.status} ${res.statusText}`);
  return data as T;
}
export const post = <T,>(path: string, body: unknown = {}) => api<T>(path, { method: "POST", body: JSON.stringify(body) });

export const keyPath = (key: string) => key.split("/").map(encodeURIComponent).join("/");

export function fmtBytes(n: number) {
  if (n < 1024) return `${n} B`;
  const u = ["KB", "MB", "GB", "TB"];
  let i = -1;
  do { n /= 1024; i++; } while (n >= 1024 && i < u.length - 1);
  return `${n.toFixed(n < 10 ? 1 : 0)} ${u[i]}`;
}

const PART = 8 * 1024 * 1024;

// Small files go in one request. Big ones go up in parts, three at a time,
// and a part that fails is retried alone instead of starting over.
export async function upload(bucket: string, key: string, file: File, onProgress: (done: number) => void) {
  const type = file.type || "application/octet-stream";
  if (file.size <= PART) {
    await api(`/api/buckets/${encodeURIComponent(bucket)}/objects/${keyPath(key)}`,
      { method: "PUT", body: file, headers: { "content-type": type } });
    onProgress(file.size);
    return;
  }
  const { upload_id } = await api<{ upload_id: string }>(
    `/api/buckets/${encodeURIComponent(bucket)}/uploads/${keyPath(key)}`,
    { method: "POST", headers: { "x-object-content-type": type } });
  const count = Math.ceil(file.size / PART);
  let next = 1, sent = 0;
  const worker = async () => {
    while (next <= count) {
      const n = next++;
      const blob = file.slice((n - 1) * PART, Math.min(n * PART, file.size));
      for (let attempt = 1; ; attempt++) {
        try {
          await api(`/api/uploads/${upload_id}/parts/${n}`, { method: "PUT", body: blob, headers: { "content-type": "application/octet-stream" } });
          break;
        } catch (e) {
          if (attempt >= 3) throw e;
        }
      }
      sent += blob.size;
      onProgress(sent);
    }
  };
  try {
    await Promise.all([worker(), worker(), worker()]);
    await post(`/api/uploads/${upload_id}/complete`, { parts: Array.from({ length: count }, (_, i) => i + 1) });
  } catch (e) {
    await api(`/api/uploads/${upload_id}`, { method: "DELETE" }).catch(() => {});
    throw e;
  }
}

// Downloads go through a short presigned link, so the browser can fetch the
// bytes directly without the key in a header.
export async function openObject(bucket: string, key: string) {
  const { url } = await post<{ url: string }>(`/api/buckets/${encodeURIComponent(bucket)}/presign/${keyPath(key)}`, { expires_in: 300 });
  window.open(url, "_blank");
}
