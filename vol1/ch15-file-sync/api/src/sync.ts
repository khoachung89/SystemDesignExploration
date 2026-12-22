#!/usr/bin/env node
// ruong-sync: a small two-way sync client for one folder.
//
//   node dist/sync.js --server http://localhost:3000 --user an --dir ./may-1 --device may-1
//
// Every few seconds it scans the folder. A file whose size or mtime changed is
// cut into chunks (the same CDC as the browser), the server is asked which
// chunks it lacks, only those are uploaded, then the new block list is
// committed with the version this device last saw (base_version). At the same
// time it long-polls the change feed and downloads what other devices saved.
// State (path → version, size, mtime, hashes) lives in <dir>/.ruong-state.json.
import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, rename, stat, unlink, writeFile } from "node:fs/promises";
import { dirname, join, relative, sep } from "node:path";
import { cdcCuts, spans } from "./chunker.js";

type Entry = { id: number; version: number; size: number; mtime: number; hashes: string[] };
type State = { cursor: number; files: Record<string, Entry> };

const args = new Map<string, string>();
for (let i = 2; i < process.argv.length; i += 2) args.set(process.argv[i].replace(/^--/, ""), process.argv[i + 1]);
const SERVER = args.get("server") ?? "http://localhost:3000";
const USER = args.get("user") ?? "an";
const DIR = args.get("dir") ?? "./ruong";
const DEVICE = args.get("device") ?? "cli";
const EVERY = Number(args.get("every") ?? 2) * 1000;
const ONCE = args.has("once");
const STATE = join(DIR, ".ruong-state.json");

let token = "";
let state: State = { cursor: 0, files: {} };
const log = (...a: unknown[]) => console.log(new Date().toISOString().slice(11, 19), ...a);

async function api(path: string, init: RequestInit = {}): Promise<Response> {
  return fetch(SERVER + path, { ...init, headers: { "content-type": "application/json", authorization: `Bearer ${token}`, ...(init.headers ?? {}) } });
}

async function apiJson<T>(path: string, init: RequestInit = {}): Promise<T> {
  const r = await api(path, init);
  if (!r.ok) throw new Error(`${path}: ${r.status} ${await r.text()}`);
  return (await r.json()) as T;
}

// The push and pull loops both save state; chain the writes so they never
// race on the temp file.
let saving: Promise<void> = Promise.resolve();
function saveState(): Promise<void> {
  saving = saving.then(async () => {
    await writeFile(STATE + ".tmp", JSON.stringify(state, null, 1));
    await rename(STATE + ".tmp", STATE);
  });
  return saving;
}

async function walk(dir: string, out: string[] = []): Promise<string[]> {
  for (const d of await readdir(dir, { withFileTypes: true })) {
    if (d.name.startsWith(".ruong") || d.name.startsWith(".")) continue;
    const p = join(dir, d.name);
    if (d.isDirectory()) await walk(p, out);
    else if (d.isFile()) out.push(p);
  }
  return out;
}

// Push and pull never touch the folder at the same time.
let lock: Promise<unknown> = Promise.resolve();
function withLock<T>(fn: () => Promise<T>): Promise<T> {
  const run = lock.then(fn, fn);
  lock = run.catch(() => {});
  return run;
}

/** True if the local file has edits this device has not uploaded yet. */
async function dirty(path: string): Promise<boolean> {
  const st = await stat(abs(path)).catch(() => null);
  if (!st) return false;
  const e = state.files[path];
  return !e || e.size !== st.size || e.mtime !== st.mtimeMs;
}

const rel = (abs: string) => "/" + relative(DIR, abs).split(sep).join("/");
const abs = (p: string) => join(DIR, ...p.split("/").filter(Boolean));

async function upload(path: string, data: Buffer, entry?: Entry) {
  const parts = spans(cdcCuts(data)).map(([a, b]) => ({ hash: createHash("sha256").update(data.subarray(a, b)).digest("hex"), a, b }));
  const check = await apiJson<{ missing: Array<{ hash: string; upload_url: string }> }>("/api/blocks/check", {
    method: "POST",
    body: JSON.stringify({ hashes: parts.map((p) => p.hash) }),
  });
  let sent = 0;
  for (const m of check.missing) {
    const p = parts.find((x) => x.hash === m.hash)!;
    const r = await fetch(SERVER + m.upload_url, { method: "PUT", body: data.subarray(p.a, p.b) as unknown as BodyInit });
    if (!r.ok) throw new Error(`upload ${m.hash.slice(0, 8)}: ${r.status}`);
    sent += p.b - p.a;
  }
  const res = await apiJson<{ status: string; id: number; path: string; version: number }>("/api/files/commit", {
    method: "POST",
    body: JSON.stringify({ path, base_version: entry?.version ?? 0, device: DEVICE, blocks: parts.map((p) => ({ hash: p.hash, size: p.b - p.a })) }),
  });
  log(`↑ ${path}: ${parts.length} chunk, gửi ${check.missing.length} chunk (${sent} B)${res.status === "conflict" ? `, XUNG ĐỘT → ${res.path}` : ` → v${res.version}`}`);
  return { res, hashes: parts.map((p) => p.hash) };
}

async function pushLocal() {
  const seen = new Set<string>();
  for (const file of await walk(DIR)) {
    const path = rel(file);
    seen.add(path);
    const st = await stat(file);
    const e = state.files[path];
    if (e && e.size === st.size && e.mtime === st.mtimeMs) continue;
    const data = await readFile(file);
    const { res, hashes } = await upload(path, data, e);
    if (res.status === "conflict") {
      // Someone else saved this path first. The server kept our bytes as a
      // separate "conflict copy"; mirror that here: rename our file to the
      // copy's name, then fetch the server's version of the original path.
      const copy = abs(res.path);
      await mkdir(dirname(copy), { recursive: true });
      await rename(file, copy);
      seen.add(res.path);
      state.files[res.path] = { id: res.id, version: res.version, size: st.size, mtime: (await stat(copy)).mtimeMs, hashes };
      delete state.files[path];
      const now = await apiJson<{ files: Array<{ id: number; path: string; version: number }> }>("/api/files");
      const theirs = now.files.find((f) => f.path === path);
      if (theirs) await download(theirs.id, path, theirs.version);
    } else {
      state.files[path] = { id: res.id, version: res.version, size: st.size, mtime: st.mtimeMs, hashes };
    }
    await saveState();
  }
  for (const [path, e] of Object.entries(state.files)) {
    if (seen.has(path)) continue;
    const r = await api(`/api/files/${e.id}`, { method: "DELETE" });
    log(`✗ ${path}: xoá trên máy → chuyển vào thùng rác (${r.status})`);
    delete state.files[path];
    await saveState();
  }
}

async function download(id: number, path: string, version: number) {
  const r = await api(`/api/files/${id}/download?version=${version}`);
  if (!r.ok) throw new Error(`download ${path}: ${r.status}`);
  const data = Buffer.from(await r.arrayBuffer());
  const target = abs(path);
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target + ".ruong-tmp", data);
  await rename(target + ".ruong-tmp", target);
  const st = await stat(target);
  state.files[path] = { id, version, size: st.size, mtime: st.mtimeMs, hashes: [] };
  log(`↓ ${path} v${version} (${data.length} B)`);
}

async function pullRemote(wait: number) {
  // Wait for news outside the lock, apply it inside.
  const feed = await apiJson<{ changes: Array<{ file_id: number; path: string; kind: string; version: number; device: string }>; cursor: number }>(
    `/api/changes?cursor=${state.cursor}&wait=${wait}`,
  );
  await withLock(() => applyChanges(feed));
}

async function applyChanges(feed: { changes: Array<{ file_id: number; path: string; kind: string; version: number; device: string }>; cursor: number }) {
  for (const c of feed.changes) {
    const mine = Object.entries(state.files).find(([, e]) => e.id === c.file_id);
    if (c.kind === "put" || c.kind === "conflict" || c.kind === "undelete") {
      if (mine && mine[1].version >= c.version && mine[0] === c.path) continue; // our own save
      if (c.device === DEVICE && c.kind !== "undelete" && mine) continue;
      const info = await api(`/api/files/${c.file_id}`);
      if (!info.ok) continue;
      const f = (await info.json()) as { version: number; deleted_at: string | null; path: string };
      if (f.deleted_at) continue;
      if (await dirty(f.path)) {
        // Never overwrite unsaved local edits; the next push turns them into
        // a conflict copy and then fetches this version.
        log(`! ${f.path}: có sửa chưa gửi trên máy này, để vòng gửi xử lý`);
        continue;
      }
      if (mine && mine[0] !== f.path) delete state.files[mine[0]];
      await download(c.file_id, f.path, f.version);
    } else if (c.kind === "delete" && mine) {
      await unlink(abs(mine[0])).catch(() => {});
      delete state.files[mine[0]];
      log(`✗ ${mine[0]}: thiết bị khác đã xoá`);
    } else if (c.kind === "move" && mine && mine[0] !== c.path) {
      await mkdir(dirname(abs(c.path)), { recursive: true });
      await rename(abs(mine[0]), abs(c.path)).catch(() => {});
      state.files[c.path] = { ...mine[1], mtime: (await stat(abs(c.path)).catch(() => ({ mtimeMs: 0 }))).mtimeMs };
      delete state.files[mine[0]];
      log(`→ ${mine[0]} ⇒ ${c.path}`);
    }
  }
  state.cursor = feed.cursor;
  await saveState();
}

async function main() {
  await mkdir(DIR, { recursive: true });
  try {
    state = JSON.parse(await readFile(STATE, "utf8"));
  } catch {
    /* first run */
  }
  const login = await fetch(SERVER + "/api/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: USER }) });
  token = ((await login.json()) as { token: string }).token;
  log(`đồng bộ ${DIR} với ${SERVER} (người dùng ${USER}, thiết bị ${DEVICE})`);
  if (state.cursor === 0) {
    // First run: take everything the server already has.
    const list = await apiJson<{ files: Array<{ id: number; path: string; version: number }>; cursor: number }>("/api/files");
    for (const f of list.files) {
      if (await dirty(f.path)) continue; // a local file already here: push decides
      await download(f.id, f.path, f.version);
    }
    state.cursor = list.cursor;
    await saveState();
  }
  if (ONCE) {
    await withLock(pushLocal);
    await pullRemote(0);
    return;
  }
  // Two loops: pull holds a long poll; push scans the folder on a timer.
  (async () => {
    for (;;) {
      try {
        await pullRemote(25);
      } catch (e) {
        log("pull:", (e as Error).message);
        await new Promise((r) => setTimeout(r, 3000));
      }
    }
  })();
  for (;;) {
    try {
      await withLock(pushLocal);
    } catch (e) {
      log("push:", (e as Error).message);
    }
    await new Promise((r) => setTimeout(r, EVERY));
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
