import { config } from "./config.js";
import { blockSig } from "./sign.js";

export const HASH_RE = /^[a-f0-9]{64}$/;

function internal(path: string, init: RequestInit = {}): Promise<Response> {
  return fetch(config.blockstoreUrl + path, {
    ...init,
    headers: { "content-type": "application/json", "x-internal-secret": config.signingSecret, ...(init.headers ?? {}) },
    signal: AbortSignal.timeout(30_000),
  });
}

async function json<T>(r: Response): Promise<T> {
  if (!r.ok) throw new Error(`block store ${r.status}: ${await r.text()}`);
  return (await r.json()) as T;
}

export async function missing(hashes: string[]): Promise<string[]> {
  const out: string[] = [];
  for (let i = 0; i < hashes.length; i += 2000) {
    const r = await internal("/internal/missing", { method: "POST", body: JSON.stringify({ hashes: hashes.slice(i, i + 2000) }) });
    out.push(...(await json<{ missing: string[] }>(r)).missing);
  }
  return out;
}

export async function list(): Promise<Array<{ hash: string; age_s: number; stored_bytes: number }>> {
  return (await json<{ blocks: Array<{ hash: string; age_s: number; stored_bytes: number }> }>(await internal("/internal/list"))).blocks;
}

export async function remove(hashes: string[]): Promise<number> {
  if (hashes.length === 0) return 0;
  return (await json<{ deleted: number }>(await internal("/internal/delete", { method: "POST", body: JSON.stringify({ hashes }) }))).deleted;
}

export async function stats(): Promise<{ blocks: number; stored_bytes: number; puts: number; dedup_puts: number; gets: number }> {
  return json(await internal("/internal/stats"));
}

/** A short-lived link the client uses to PUT or GET one block. */
export function link(method: "GET" | "PUT", hash: string, base = config.publicBlockPath): string {
  const exp = Math.floor(Date.now() / 1000) + config.linkTtlS;
  return `${base}/${hash}?exp=${exp}&sig=${blockSig(config.signingSecret, method, hash, exp)}`;
}

/** Server-side read, used by the download endpoint. */
export async function read(hash: string): Promise<Response> {
  const r = await fetch(config.blockstoreUrl + link("GET", hash, "/blocks"), { signal: AbortSignal.timeout(30_000) });
  if (!r.ok) throw new Error(`block ${hash.slice(0, 12)}: ${r.status}`);
  return r;
}
