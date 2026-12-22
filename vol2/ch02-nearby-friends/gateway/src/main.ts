// WebSocket gateway for "Gần Nhau". Each connection is one signed-in user.
//
//   client → gateway   {"t":"loc","lat","lng"}   my new position
//                      {"t":"radius","m"}        how far "nearby" reaches
//   gateway → client   {"t":"nearby","friends":[...]}  full list (after connect, move, radius change)
//                      {"t":"friend",...}         one friend moved and is within range
//                      {"t":"gone","id"}          a friend left the range
//
// Every location update is: cached in Redis with a TTL (so a friend who just
// connected can see you), published on your channel (to friends online now),
// and appended to a history stream (written to PostgreSQL by a worker).
import http from "node:http";
import { Redis } from "ioredis";
import { WebSocketServer, type WebSocket } from "ws";
import * as cfg from "./config.ts";
import { distanceM, validLatLng } from "./geo.ts";
import { PubSub } from "./pubsub.ts";
import { readToken } from "./token.ts";

type Pos = { lat: number; lng: number; at: number };
type Conn = {
  ws: WebSocket;
  uid: number;
  pos: Pos | null;
  radius: number;
  friends: Set<number>;
  friendPos: Map<number, Pos>;
  near: Set<number>;
  lastUpdate: number;
};

const redis = new Redis(cfg.REDIS_URL, { maxRetriesPerRequest: 2 });
const events = new Redis(cfg.REDIS_URL, { maxRetriesPerRequest: null }); // friends:changed
const byChannel = new Map<string, Set<Conn>>(); // "loc:<friend>" → local connections that care
const byUser = new Map<number, Set<Conn>>(); // a user may have two tabs open
const counters = { connects: 0, msgs_in: 0, msgs_out: 0, published: 0, fanned_out: 0, dropped_rate: 0 };

const chan = (uid: number) => `loc:${uid}`;
const pubsub = new PubSub(cfg.PUBSUB_URLS, onFriendMoved);

function send(c: Conn, msg: unknown) {
  if (c.ws.readyState === c.ws.OPEN) {
    c.ws.send(JSON.stringify(msg));
    counters.msgs_out++;
  }
}

function fresh(p: Pos | undefined, now = Date.now()): p is Pos {
  return !!p && now - p.at < cfg.LOC_TTL_S * 1000;
}

function nearbyList(c: Conn) {
  const out: { id: number; lat: number; lng: number; at: number; d: number }[] = [];
  c.near.clear();
  if (!c.pos) return out;
  for (const [id, p] of c.friendPos) {
    if (!fresh(p)) continue;
    const d = distanceM(c.pos.lat, c.pos.lng, p.lat, p.lng);
    if (d <= c.radius) {
      out.push({ id, ...p, d: Math.round(d) });
      c.near.add(id);
    }
  }
  return out.sort((a, b) => a.d - b.d);
}

function sendNearby(c: Conn) {
  send(c, { t: "nearby", radius: c.radius, friends: nearbyList(c) });
}

/** A friend published a position: tell each local user who cares, if it matters to them. */
function onFriendMoved(channel: string, message: string) {
  const conns = byChannel.get(channel);
  if (!conns) return;
  let p: { id: number; lat: number; lng: number; at: number };
  try {
    p = JSON.parse(message);
  } catch {
    return;
  }
  for (const c of conns) {
    c.friendPos.set(p.id, { lat: p.lat, lng: p.lng, at: p.at });
    if (!c.pos) continue;
    const d = distanceM(c.pos.lat, c.pos.lng, p.lat, p.lng);
    if (d <= c.radius) {
      c.near.add(p.id);
      send(c, { t: "friend", id: p.id, lat: p.lat, lng: p.lng, at: p.at, d: Math.round(d) });
      counters.fanned_out++;
    } else if (c.near.delete(p.id)) {
      send(c, { t: "gone", id: p.id });
    }
  }
}

async function loadFriends(uid: number): Promise<number[]> {
  const r = await fetch(`${cfg.API_URL}/internal/friends/${uid}`, { headers: { "x-internal-secret": cfg.SECRET } });
  if (!r.ok) throw new Error(`friends ${r.status}`);
  return ((await r.json()) as { friends: number[] }).friends;
}

async function lastPositions(ids: number[]): Promise<Map<number, Pos>> {
  const out = new Map<number, Pos>();
  if (ids.length === 0) return out;
  const vals = await redis.mget(ids.map((id) => `pos:${id}`));
  vals.forEach((v, i) => {
    if (v) out.set(ids[i], JSON.parse(v) as Pos);
  });
  return out;
}

async function setFriends(c: Conn, ids: number[]) {
  const next = new Set(ids);
  const added = ids.filter((id) => !c.friends.has(id));
  const removed = [...c.friends].filter((id) => !next.has(id));
  for (const id of added) {
    const k = chan(id);
    if (!byChannel.has(k)) byChannel.set(k, new Set());
    byChannel.get(k)!.add(c);
  }
  for (const id of removed) {
    byChannel.get(chan(id))?.delete(c);
    if (byChannel.get(chan(id))?.size === 0) byChannel.delete(chan(id));
    c.friendPos.delete(id);
    c.near.delete(id);
  }
  c.friends = next;
  // Subscribe first, then read cached positions: an update that lands in
  // between is seen twice, which is harmless; the other order could miss it.
  await pubsub.acquire(added.map(chan));
  await pubsub.release(removed.map(chan));
  for (const [id, p] of await lastPositions(added)) {
    const known = c.friendPos.get(id);
    if (!known || known.at < p.at) c.friendPos.set(id, p);
  }
}

async function onLocation(c: Conn, lat: number, lng: number) {
  const now = Date.now();
  if (now - c.lastUpdate < cfg.MIN_UPDATE_MS) {
    counters.dropped_rate++;
    return;
  }
  c.lastUpdate = now;
  c.pos = { lat, lng, at: now };
  const body = JSON.stringify({ id: c.uid, lat, lng, at: now });
  await Promise.all([
    redis.set(`pos:${c.uid}`, JSON.stringify(c.pos), "EX", cfg.LOC_TTL_S),
    redis.xadd(cfg.HISTORY_STREAM, "MAXLEN", "~", String(cfg.HISTORY_MAXLEN), "*", "u", String(c.uid), "lat", String(lat), "lng", String(lng), "at", String(now)),
    pubsub.publish(chan(c.uid), body),
  ]);
  counters.published++;
  // My own other tabs on this gateway move too.
  for (const other of byUser.get(c.uid) ?? []) if (other !== c) other.pos = { ...c.pos };
  sendNearby(c);
}

async function onConnect(ws: WebSocket, uid: number) {
  counters.connects++;
  const c: Conn = { ws, uid, pos: null, radius: cfg.DEFAULT_RADIUS_M, friends: new Set(), friendPos: new Map(), near: new Set(), lastUpdate: 0 };
  if (!byUser.has(uid)) byUser.set(uid, new Set());
  byUser.get(uid)!.add(c);
  // Messages that arrive while the friend list is still loading wait for it.
  let setupDone!: () => void;
  const ready = new Promise<void>((res) => (setupDone = res));

  ws.on("message", async (raw) => {
    counters.msgs_in++;
    await ready;
    let m: { t?: string; lat?: unknown; lng?: unknown; m?: unknown };
    try {
      m = JSON.parse(String(raw));
    } catch {
      return send(c, { t: "error", error: "bad json" });
    }
    try {
      if (m.t === "loc" && validLatLng(m.lat, m.lng)) await onLocation(c, m.lat as number, m.lng as number);
      else if (m.t === "radius" && typeof m.m === "number" && m.m >= 100 && m.m <= cfg.MAX_RADIUS_M) {
        c.radius = m.m;
        sendNearby(c);
      } else if (m.t === "ping") send(c, { t: "pong" });
      else send(c, { t: "error", error: "unknown message" });
    } catch (e) {
      send(c, { t: "error", error: String(e) });
    }
  });
  ws.on("close", async () => {
    byUser.get(uid)?.delete(c);
    if (byUser.get(uid)?.size === 0) byUser.delete(uid);
    await setFriends(c, []).catch(() => {});
  });

  try {
    await setFriends(c, await loadFriends(uid));
    const mine = (await lastPositions([uid])).get(uid);
    if (fresh(mine)) c.pos = mine;
    send(c, { t: "hello", uid, replica: cfg.REPLICA, friends: c.friends.size, me: c.pos });
    sendNearby(c);
    setupDone();
  } catch (e) {
    send(c, { t: "error", error: `could not load friends: ${e}` });
    ws.close(1011, "friends unavailable");
  }
}

// Friend lists change rarely. The API announces each change; whichever
// gateway holds either user reloads that user's list.
events.subscribe("friends:changed");
events.on("message", async (_ch, msg) => {
  try {
    const { a, b } = JSON.parse(msg) as { a: number; b: number };
    for (const uid of [a, b]) {
      for (const c of byUser.get(uid) ?? []) {
        await setFriends(c, await loadFriends(uid));
        sendNearby(c);
      }
    }
  } catch (e) {
    console.error("friends:changed", e);
  }
});

const server = http.createServer(async (req, res) => {
  if (req.url === "/healthz") {
    const ok = (await pubsub.ping()) && (await redis.ping().then(() => true, () => false));
    res.writeHead(ok ? 200 : 503).end(ok ? "ok" : "redis down");
    return;
  }
  if (req.url === "/stats") {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ replica: cfg.REPLICA, connections: [...byUser.values()].reduce((n, s) => n + s.size, 0), users: byUser.size, ...counters, ...pubsub.stats() }));
    return;
  }
  res.writeHead(404).end();
});

const wss = new WebSocketServer({ noServer: true, maxPayload: 4096 });
server.on("upgrade", (req, socket, head) => {
  const url = new URL(req.url ?? "/", "http://x");
  if (url.pathname !== "/ws") return socket.destroy();
  const uid = readToken(url.searchParams.get("token") ?? "", cfg.SECRET);
  if (!uid) {
    socket.write("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");
    return socket.destroy();
  }
  wss.handleUpgrade(req, socket, head, (ws) => {
    // With noServer the library does not emit "connection" by itself.
    wss.emit("connection", ws, req);
    onConnect(ws, uid);
  });
});

// Keep-alive: drop connections whose client stopped answering pings.
// A socket must be marked alive when it connects, or the first tick drops it.
const alive = new WeakMap<WebSocket, boolean>();
wss.on("connection", (ws) => {
  alive.set(ws, true);
  ws.on("pong", () => alive.set(ws, true));
});
setInterval(() => {
  for (const ws of wss.clients) {
    if (!alive.get(ws)) ws.terminate();
    else {
      alive.set(ws, false);
      ws.ping();
    }
  }
}, 30_000).unref();

// On shutdown, close sockets with "going away" so clients reconnect elsewhere.
function shutdown() {
  for (const ws of wss.clients) ws.close(1001, "server restarting");
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 5000).unref();
}
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);

server.listen(cfg.PORT, () => console.log(`gateway ${cfg.REPLICA} on :${cfg.PORT}, pubsub shards ${cfg.PUBSUB_URLS.length}`));
