import Fastify from "fastify";
import { config, STRATEGIES, type Strategy } from "./config.js";
import { horizonEnd, LAB_HOTEL, poolFor, setupAll, shardOf, shards } from "./db.js";
import { addDays, isDate, nightsBetween, today } from "./dates.js";
import { capFor } from "./inventory.js";
import { cached, redis } from "./cache.js";
import * as R from "./reservations.js";
import * as lab from "./lab.js";

const app = Fastify({ logger: { level: "warn" } });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
let lastSweep: R.SweepStats & { at: string } = { checked: 0, expired: 0, reconciled_paid: 0, skipped: 0, at: "" };
let pendingTtlS = config.pendingTtlS;

function stayError(from: unknown, to: unknown): string | null {
  if (!isDate(from) || !isDate(to)) return "ngày phải có dạng YYYY-MM-DD";
  if (to <= from) return "ngày trả phòng phải sau ngày nhận phòng";
  if (from < today()) return "ngày nhận phòng đã qua";
  if (to > horizonEnd()) return `chỉ nhận đặt tới ${horizonEnd()}`;
  if (nightsBetween(from, to).length > 14) return "tối đa 14 đêm";
  return null;
}

app.get("/healthz", async () => ({ ok: true, instance: config.instance }));

// Search all shards at once and merge. Each shard only knows its own hotels.
app.get("/api/search", async (req, reply) => {
  const q = req.query as { city?: string; from?: string; to?: string; guests?: string };
  const from = q.from ?? addDays(today(), 7);
  const to = q.to ?? addDays(from, 2);
  const err = stayError(from, to);
  if (err) return reply.code(400).send({ error: err });
  const guests = Math.max(1, Number(q.guests ?? 2));
  const nights = nightsBetween(from, to);
  const started = performance.now();
  const parts = await Promise.all(
    shards.map((p, i) =>
      p
        .query(
          `SELECT h.id, h.name, h.city, h.stars, t.id AS room_type_id, t.name AS room_name, t.capacity,
                  min(floor(i.total * (100 + $4) / 100.0) - i.reserved)::int AS left,
                  sum(p.price_vnd)::bigint AS price
           FROM hotels h JOIN room_types t ON t.hotel_id = h.id
           JOIN room_inventory i ON i.room_type_id = t.id AND i.night = ANY($1::date[])
           JOIN room_rates p ON p.room_type_id = t.id AND p.night = i.night
           WHERE NOT h.lab AND ($2::text IS NULL OR h.city = $2) AND t.capacity >= $3
           GROUP BY h.id, t.id HAVING count(*) = $5 ORDER BY h.id, t.id`,
          [nights, q.city || null, guests, config.overbookPct, nights.length],
        )
        .then((r) => r.rows.map((row) => ({ ...row, shard: i }))),
    ),
  );
  const byHotel = new Map<number, any>();
  for (const row of parts.flat()) {
    const h = byHotel.get(row.id) ?? { id: row.id, name: row.name, city: row.city, stars: row.stars, shard: row.shard, rooms: [] };
    h.rooms.push({ room_type_id: row.room_type_id, name: row.room_name, capacity: row.capacity, left: Math.max(0, row.left), price_vnd: row.price });
    byHotel.set(row.id, h);
  }
  const hotels = [...byHotel.values()].filter((h) => h.rooms.some((r: any) => r.left > 0));
  return { from, to, guests, shards_asked: shards.length, ms: Math.round(performance.now() - started), hotels };
});

app.get("/api/cities", async () => {
  const parts = await Promise.all(shards.map((p) => p.query("SELECT DISTINCT city FROM hotels WHERE NOT lab")));
  return parts.flatMap((p) => p.rows.map((r) => r.city)).sort();
});

// One hotel, night by night. Cached in Redis; the booking itself never trusts
// the cache, it always checks the database.
app.get("/api/hotels/:id", async (req, reply) => {
  const id = Number((req.params as { id: string }).id);
  const q = req.query as { from?: string; to?: string };
  const from = q.from ?? addDays(today(), 7);
  const to = q.to ?? addDays(from, 2);
  const err = stayError(from, to);
  if (err) return reply.code(400).send({ error: err });
  const pool = poolFor(id);
  const { value, hit } = await cached(id, `${from}:${to}`, async () => {
    const h = await pool.query("SELECT id, name, city, stars FROM hotels WHERE id = $1", [id]);
    if (!h.rows[0]) return null;
    const rows = await pool.query(
      `SELECT t.id AS room_type_id, t.name, t.capacity, i.night, i.total, i.reserved, p.price_vnd
       FROM room_types t JOIN room_inventory i ON i.room_type_id = t.id
       JOIN room_rates p ON p.room_type_id = t.id AND p.night = i.night
       WHERE t.hotel_id = $1 AND i.night >= $2 AND i.night < $3 ORDER BY t.id, i.night`,
      [id, from, to],
    );
    const rooms = new Map<number, any>();
    for (const r of rows.rows) {
      const room = rooms.get(r.room_type_id) ?? { room_type_id: r.room_type_id, name: r.name, capacity: r.capacity, price_vnd: 0, left: Infinity, nights: [] };
      const cap = capFor(r.total);
      room.nights.push({ night: r.night, total: r.total, cap, reserved: r.reserved, left: Math.max(0, cap - r.reserved), price_vnd: r.price_vnd });
      room.price_vnd += r.price_vnd;
      room.left = Math.min(room.left, Math.max(0, cap - r.reserved));
      rooms.set(r.room_type_id, room);
    }
    return { ...h.rows[0], shard: shardOf(id), from, to, rooms: [...rooms.values()] };
  });
  if (!value) return reply.code(404).send({ error: "không có khách sạn này" });
  return { ...value, cache: hit ? "hit" : "miss", served_by: config.instance };
});

app.post("/api/reservations", async (req, reply) => {
  const b = (req.body ?? {}) as Record<string, unknown>;
  const strategy = (b.strategy as Strategy) ?? config.defaultStrategy;
  if (typeof b.id !== "string" || !UUID.test(b.id)) return reply.code(400).send({ error: "id phải là UUID do trình duyệt tạo" });
  if (!STRATEGIES.includes(strategy)) return reply.code(400).send({ error: "strategy không hợp lệ" });
  const err = stayError(b.check_in, b.check_out);
  if (err) return reply.code(400).send({ error: err });
  const name = String(b.guest_name ?? "").trim();
  const email = String(b.guest_email ?? "").trim().toLowerCase();
  const rooms = Number(b.rooms ?? 1);
  if (!name || name.length > 80) return reply.code(400).send({ error: "cần tên khách (tối đa 80 ký tự)" });
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || email.length > 120) return reply.code(400).send({ error: "email không hợp lệ" });
  if (!Number.isInteger(rooms) || rooms < 1 || rooms > 5) return reply.code(400).send({ error: "số phòng từ 1 đến 5" });
  const hotelId = Number(b.hotel_id);
  const roomTypeId = Number(b.room_type_id);
  if (!Number.isInteger(hotelId) || !Number.isInteger(roomTypeId)) return reply.code(400).send({ error: "thiếu khách sạn hoặc loại phòng" });

  const out = await R.create(
    { id: b.id, hotel_id: hotelId, room_type_id: roomTypeId, check_in: b.check_in as string, check_out: b.check_out as string, rooms, guest_name: name, guest_email: email },
    strategy,
  );
  switch (out.kind) {
    case "created":
      return reply.code(201).send({ ...out.reservation, replayed: false, retries: out.retries, ms: out.ms });
    case "replayed":
      return reply.code(200).send({ ...out.reservation, replayed: true, ms: out.ms });
    case "sold_out":
      return reply.code(409).send({ error: `hết phòng đêm ${out.night}`, night: out.night });
    case "conflict":
      return reply.code(503).send({ error: "đang có quá nhiều người đặt cùng phòng, thử lại sau giây lát" });
    case "mismatch":
      return reply.code(422).send({ error: "id này đã dùng cho một yêu cầu đặt phòng khác" });
  }
});

app.get("/api/reservations", async (req) => {
  const q = req.query as { email?: string; limit?: string };
  return R.list(q.email?.trim().toLowerCase() || undefined, Math.min(100, Number(q.limit ?? 30)));
});

app.get("/api/reservations/:id", async (req, reply) => {
  const id = (req.params as { id: string }).id;
  if (!UUID.test(id)) return reply.code(400).send({ error: "id không hợp lệ" });
  const r = await R.find(id);
  return r ?? reply.code(404).send({ error: "không tìm thấy" });
});

app.post("/api/reservations/:id/pay", async (req, reply) => {
  const id = (req.params as { id: string }).id;
  if (!UUID.test(id)) return reply.code(400).send({ error: "id không hợp lệ" });
  const out = await R.pay(id);
  if (!out) return reply.code(404).send({ error: "không tìm thấy" });
  switch (out.kind) {
    case "paid":
      return { result: "paid", reservation: out.reservation };
    case "unknown":
      return reply.code(202).send({ result: "unknown", reason: out.reason, reservation: out.reservation });
    case "failed":
      return reply.code(402).send({ result: "failed", reason: out.reason, reservation: out.reservation });
    case "too_late":
      return reply.code(409).send({ result: "too_late", refunded: out.refunded, reservation: out.reservation });
    case "not_payable":
      return reply.code(409).send({ result: "not_payable", reservation: out.reservation });
  }
});

app.post("/api/reservations/:id/cancel", async (req, reply) => {
  const id = (req.params as { id: string }).id;
  if (!UUID.test(id)) return reply.code(400).send({ error: "id không hợp lệ" });
  const out = await R.cancel(id);
  if (!out) return reply.code(404).send({ error: "không tìm thấy" });
  if (out.kind === "not_cancellable") return reply.code(409).send({ result: "not_cancellable", reservation: out.reservation });
  return { result: "cancelled", refunded: out.refunded, reservation: out.reservation };
});

// ---- lab ----
app.post("/api/lab/race", async (req, reply) => {
  const b = (req.body ?? {}) as { strategy?: string; requests?: number; rooms_left?: number; nights?: number };
  const strategy = (b.strategy ?? "atomic") as Strategy;
  if (!STRATEGIES.includes(strategy)) return reply.code(400).send({ error: "strategy không hợp lệ" });
  const requests = Math.min(200, Math.max(1, Number(b.requests ?? 50)));
  const roomsLeft = Math.min(11, Math.max(0, Number(b.rooms_left ?? 1)));
  const nights = Math.min(5, Math.max(1, Number(b.nights ?? 1)));
  return lab.race(strategy, requests, roomsLeft, nights);
});

app.post("/api/lab/double-submit", async (req) => {
  const b = (req.body ?? {}) as { copies?: number };
  return lab.doubleSubmit(Math.min(50, Math.max(2, Number(b.copies ?? 5))));
});

app.get("/api/lab/settings", async () => ({ pending_ttl_s: pendingTtlS, overbook_pct: config.overbookPct, default_strategy: config.defaultStrategy, last_sweep: lastSweep }));
app.post("/api/lab/settings", async (req) => {
  const b = (req.body ?? {}) as { pending_ttl_s?: number };
  if (b.pending_ttl_s !== undefined) pendingTtlS = Math.min(3600, Math.max(5, Number(b.pending_ttl_s)));
  return { pending_ttl_s: pendingTtlS, note: "chỉ đổi trên bản đang trả lời yêu cầu này" };
});

app.post("/api/lab/sweep", async () => {
  const s = await R.sweep(pendingTtlS);
  lastSweep = { ...s, at: new Date().toISOString() };
  return lastSweep;
});

// A live view of every shard: who has which hotels and how many bookings.
app.get("/api/shards", async () => {
  return Promise.all(
    shards.map(async (p, i) => {
      const hotels = await p.query("SELECT id, name FROM hotels ORDER BY id");
      const st = await p.query("SELECT status, count(*)::int AS n FROM reservations WHERE hotel_id <> $1 GROUP BY status", [LAB_HOTEL]);
      const counts: Record<string, number> = { pending: 0, paid: 0, cancelled: 0, expired: 0 };
      for (const r of st.rows) counts[r.status] = r.n;
      const bad = await p.query("SELECT count(*)::int AS n FROM room_inventory WHERE reserved > floor(total * (100 + $1) / 100.0)", [config.overbookPct]);
      return { shard: i, hotels: hotels.rows, reservations: counts, nights_oversold: bad.rows[0].n, pool: { total: p.totalCount, idle: p.idleCount, waiting: p.waitingCount } };
    }),
  );
});

// Consistency check: for every night, the rooms counted as reserved must equal
// the rooms held by pending and paid bookings. If they differ, a bug (or the
// naive strategy) let the numbers drift.
app.get("/api/audit", async () => {
  const parts = await Promise.all(
    shards.map((p, i) =>
      p
        .query(
          `WITH held AS (
             SELECT r.room_type_id, d::date AS night, sum(r.rooms)::int AS rooms
             FROM reservations r, generate_series(r.check_in, r.check_out - 1, interval '1 day') d
             WHERE r.status IN ('pending','paid') GROUP BY 1, 2)
           SELECT i.hotel_id, i.room_type_id, i.night, i.reserved, coalesce(h.rooms, 0) AS held
           FROM room_inventory i LEFT JOIN held h ON h.room_type_id = i.room_type_id AND h.night = i.night
           WHERE i.reserved <> coalesce(h.rooms, 0) AND i.hotel_id <> $1
           ORDER BY 1, 2, 3 LIMIT 50`,
          [LAB_HOTEL],
        )
        .then((r) => ({ shard: i, mismatches: r.rows })),
    ),
  );
  return { ok: parts.every((p) => p.mismatches.length === 0), shards: parts };
});

async function main() {
  await setupAll();
  setInterval(() => {
    R.sweep(pendingTtlS)
      .then((s) => {
        if (s.checked > 0) lastSweep = { ...s, at: new Date().toISOString() };
      })
      .catch((e) => console.error("sweep failed:", (e as Error).message));
  }, config.sweepEveryMs);
  await app.listen({ host: "0.0.0.0", port: config.port });
  console.log(`reservation ${config.instance} on :${config.port}, ${shards.length} shards, strategy ${config.defaultStrategy}`);
}

const shutdown = async () => {
  await app.close();
  await Promise.all(shards.map((p) => p.end()));
  redis.disconnect();
  process.exit(0);
};
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
