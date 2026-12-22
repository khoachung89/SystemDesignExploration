import { cdcCuts, fixedCuts, spans } from "./chunker";

export type FileRow = { id: number; path: string; version: number; size: number; updated_at: string; updated_by: string; deleted_at: string | null; versions?: number };
export type Change = { seq: number; file_id: number; path: string; kind: string; version: number; device: string; at: string };

let token = localStorage.getItem("ruong.token") ?? "";
export const user = () => localStorage.getItem("ruong.user") ?? "";
export const device = () => {
  let d = localStorage.getItem("ruong.device");
  if (!d) localStorage.setItem("ruong.device", (d = "trinh-duyet-" + Math.random().toString(36).slice(2, 6)));
  return d;
};

export async function login(name: string) {
  const r = await fetch("/api/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name }) });
  const j = await r.json();
  if (!r.ok) throw new Error(j.error);
  token = j.token;
  localStorage.setItem("ruong.token", token);
  localStorage.setItem("ruong.user", j.user);
}

export function logout() {
  token = "";
  localStorage.removeItem("ruong.token");
  localStorage.removeItem("ruong.user");
}

export async function api<T = any>(path: string, init: RequestInit = {}): Promise<T> {
  const r = await fetch(path, { ...init, headers: { "content-type": "application/json", authorization: `Bearer ${token}`, ...(init.headers ?? {}) } });
  if (r.status === 401) {
    logout();
    location.reload();
  }
  if (r.status === 204) return undefined as T;
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.error ?? r.statusText), { status: r.status, body: j });
  return j as T;
}

async function sha256(b: Uint8Array): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", b as unknown as BufferSource);
  return [...new Uint8Array(d)].map((x) => x.toString(16).padStart(2, "0")).join("");
}

export type Progress = { phase: string; chunks: number; missing: number; sentBytes: number; needBytes: number; totalBytes: number };

/**
 * Upload one file the way the sync client does: cut, hash, ask which chunks
 * are missing, PUT only those, then commit the block list.
 */
export async function uploadFile(path: string, file: Blob, baseVersion: number, onProgress: (p: Progress) => void) {
  const data = new Uint8Array(await file.arrayBuffer());
  const p: Progress = { phase: "Đang cắt và băm", chunks: 0, missing: 0, sentBytes: 0, needBytes: 0, totalBytes: data.length };
  onProgress({ ...p });
  const parts: Array<{ hash: string; a: number; b: number }> = [];
  for (const [a, b] of spans(cdcCuts(data))) parts.push({ hash: await sha256(data.subarray(a, b)), a, b });
  p.chunks = parts.length;
  p.phase = "Hỏi máy chủ thiếu chunk nào";
  onProgress({ ...p });
  const check = await api<{ missing: Array<{ hash: string; upload_url: string }> }>("/api/blocks/check", { method: "POST", body: JSON.stringify({ hashes: parts.map((x) => x.hash) }) });
  p.missing = check.missing.length;
  const byHash = new Map(parts.map((x) => [x.hash, x]));
  p.needBytes = check.missing.reduce((s, m) => s + (byHash.get(m.hash)!.b - byHash.get(m.hash)!.a), 0);
  p.phase = check.missing.length ? "Đang tải lên chunk còn thiếu" : "Máy chủ đã có đủ chunk";
  onProgress({ ...p });
  const queue = [...check.missing];
  await Promise.all(
    Array.from({ length: 4 }, async () => {
      for (let m = queue.shift(); m; m = queue.shift()) {
        const x = byHash.get(m.hash)!;
        for (let attempt = 1; ; attempt++) {
          const r = await fetch(m.upload_url, { method: "PUT", body: data.subarray(x.a, x.b) as unknown as BodyInit }).catch(() => null);
          if (r?.ok) break;
          if (attempt >= 4) throw new Error(`Tải chunk ${m.hash.slice(0, 8)} lỗi`);
          await new Promise((res) => setTimeout(res, 300 * 2 ** attempt));
        }
        p.sentBytes += x.b - x.a;
        onProgress({ ...p });
      }
    }),
  );
  p.phase = "Đang lưu phiên bản";
  onProgress({ ...p });
  const res = await api<{ status: string; path: string; version: number }>("/api/files/commit", {
    method: "POST",
    body: JSON.stringify({ path, base_version: baseVersion, device: device(), blocks: parts.map((x) => ({ hash: x.hash, size: x.b - x.a })) }),
  });
  p.phase = res.status === "conflict" ? `Xung đột: đã lưu thành ${res.path}` : `Đã lưu v${res.version}`;
  onProgress({ ...p });
  return res;
}

/** Download by manifest: fetch each block from the block store and join. */
export async function downloadFile(id: number, version?: number) {
  const m = await api<{ path: string; blocks: Array<{ url: string }> }>(`/api/files/${id}/manifest${version ? `?version=${version}` : ""}`);
  const parts: BlobPart[] = [];
  for (const b of m.blocks) parts.push(await (await fetch(b.url)).arrayBuffer());
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob(parts));
  a.download = m.path.split("/").pop() ?? "file";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}

/** For the lab: how many chunks of b are new compared with a? */
export async function compareChunking(a: Uint8Array, b: Uint8Array) {
  const run = async (cutsA: number[], cutsB: number[]) => {
    const old = new Set<string>();
    for (const [x, y] of spans(cutsA)) old.add(await sha256(a.subarray(x, y)));
    let fresh = 0, freshBytes = 0;
    const sizes: number[] = [];
    for (const [x, y] of spans(cutsB)) {
      sizes.push(y - x);
      if (!old.has(await sha256(b.subarray(x, y)))) { fresh++; freshBytes += y - x; }
    }
    return { total: cutsB.length, fresh, freshBytes, sizes };
  };
  return { cdc: await run(cdcCuts(a), cdcCuts(b)), fixed: await run(fixedCuts(a.length), fixedCuts(b.length)) };
}

export const fmtBytes = (n: number) =>
  n < 1024 ? `${n} B` : n < 1024 ** 2 ? `${(n / 1024).toFixed(1)} KB` : n < 1024 ** 3 ? `${(n / 1024 ** 2).toFixed(1)} MB` : `${(n / 1024 ** 3).toFixed(2)} GB`;
