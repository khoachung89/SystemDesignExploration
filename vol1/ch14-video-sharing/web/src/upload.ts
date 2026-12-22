// Resumable multipart upload straight to the object store.
//
// The API gives a signed "start" link. We open an upload, send fixed-size
// parts a few at a time, retry any part that fails, and finish with
// "complete". The upload id is saved in localStorage with the file's name,
// size and date, so if the tab is closed or the network drops, picking the
// same file again asks the store which parts it already has and sends only
// the rest.

export type Progress = { sent: number; total: number; parts: number; done: number; retries: number; resumed: number };
type Saved = { videoId: number; uploadId: string; partSize: number; base: string };

const keyFor = (f: File) => `upload:${f.name}:${f.size}:${f.lastModified}`;
export const savedFor = (f: File): Saved | null => {
  try { return JSON.parse(localStorage.getItem(keyFor(f)) || "null"); } catch { return null; }
};
export const forget = (f: File) => localStorage.removeItem(keyFor(f));

export async function startUpload(f: File, videoId: number, startUrl: string, base: string, partSize: number): Promise<Saved> {
  const r = await fetch(startUrl, { method: "POST" });
  if (!r.ok) throw new Error(`không mở được phiên upload (${r.status})`);
  const { upload_id } = await r.json();
  const s: Saved = { videoId, uploadId: upload_id, partSize, base };
  localStorage.setItem(keyFor(f), JSON.stringify(s));
  return s;
}

export async function sendParts(
  f: File, s: Saved, onProgress: (p: Progress) => void, signal: AbortSignal, parallel = 3,
): Promise<void> {
  const total = Math.ceil(f.size / s.partSize);
  const st = await fetch(`${s.base}/${s.uploadId}`, { signal });
  if (!st.ok) throw new Error(`phiên upload đã hết hạn (${st.status}), hãy chọn lại file`);
  const have = new Map<number, number>((await st.json()).parts.map((p: { n: number; size: number }) => [p.n, p.size]));
  const expected = (n: number) => Math.min(s.partSize, f.size - (n - 1) * s.partSize);
  const todo: number[] = [];
  for (let n = 1; n <= total; n++) if (have.get(n) !== expected(n)) todo.push(n);
  const p: Progress = { sent: 0, total: f.size, parts: total, done: total - todo.length, retries: 0, resumed: total - todo.length };
  p.sent = [...have.entries()].filter(([n, sz]) => sz === expected(n)).reduce((a, [, sz]) => a + sz, 0);
  onProgress({ ...p });

  const worker = async () => {
    while (todo.length) {
      if (signal.aborted) throw new DOMException("aborted", "AbortError");
      const n = todo.shift()!;
      const blob = f.slice((n - 1) * s.partSize, n * s.partSize);
      for (let attempt = 0; ; attempt++) {
        try {
          const r = await fetch(`${s.base}/${s.uploadId}/parts/${n}`, { method: "PUT", body: blob, signal });
          if (!r.ok) throw new Error(`part ${n}: ${r.status}`);
          break;
        } catch (e) {
          if (signal.aborted || attempt >= 4) throw e;
          p.retries++;
          await new Promise((res) => setTimeout(res, 300 * 2 ** attempt));
        }
      }
      p.sent += blob.size; p.done++;
      onProgress({ ...p });
    }
  };
  await Promise.all(Array.from({ length: Math.min(parallel, todo.length || 1) }, worker));
  const c = await fetch(`${s.base}/${s.uploadId}/complete`, {
    method: "POST", body: JSON.stringify({ parts: total }), headers: { "content-type": "application/json" }, signal,
  });
  if (!c.ok) throw new Error(`hoàn tất thất bại: ${(await c.json()).error}`);
  forget(f);
}
