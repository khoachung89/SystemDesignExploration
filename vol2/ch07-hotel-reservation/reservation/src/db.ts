import pg from "pg";
import { config } from "./config.js";
import { addDays, today } from "./dates.js";

// Keep DATE columns as "YYYY-MM-DD" strings instead of JS Dates, so time zones
// never shift a night by one.
pg.types.setTypeParser(1082, (v) => v);
// BIGINT sums come back as strings by default; our numbers are small.
pg.types.setTypeParser(20, (v) => Number(v));

export const shards: pg.Pool[] = config.shardUrls.map(
  (url) => new pg.Pool({ connectionString: url, max: config.poolSize }),
);

// Every hotel, its room types, prices, inventory and bookings live on one
// shard. A booking therefore never needs a transaction across two databases.
export function shardOf(hotelId: number): number {
  return hotelId % shards.length;
}
export function poolFor(hotelId: number): pg.Pool {
  return shards[shardOf(hotelId)];
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS hotels (
  id     INT PRIMARY KEY,
  name   TEXT NOT NULL,
  city   TEXT NOT NULL,
  stars  INT  NOT NULL,
  lab    BOOLEAN NOT NULL DEFAULT false
);
CREATE TABLE IF NOT EXISTS room_types (
  id        INT PRIMARY KEY,
  hotel_id  INT NOT NULL REFERENCES hotels(id),
  name      TEXT NOT NULL,
  capacity  INT NOT NULL
);
-- One row per room type per night: how many rooms exist and how many are sold.
-- version is only used by the optimistic strategy.
CREATE TABLE IF NOT EXISTS room_inventory (
  hotel_id      INT  NOT NULL,
  room_type_id  INT  NOT NULL REFERENCES room_types(id),
  night         DATE NOT NULL,
  total         INT  NOT NULL,
  reserved      INT  NOT NULL DEFAULT 0 CHECK (reserved >= 0),
  version       INT  NOT NULL DEFAULT 0,
  PRIMARY KEY (hotel_id, room_type_id, night)
);
CREATE TABLE IF NOT EXISTS room_rates (
  room_type_id  INT  NOT NULL REFERENCES room_types(id),
  night         DATE NOT NULL,
  price_vnd     INT  NOT NULL,
  PRIMARY KEY (room_type_id, night)
);
-- id is chosen by the client when the booking form opens, so sending the
-- same form twice can never create two bookings.
CREATE TABLE IF NOT EXISTS reservations (
  id               UUID PRIMARY KEY,
  hotel_id         INT  NOT NULL,
  room_type_id     INT  NOT NULL REFERENCES room_types(id),
  check_in         DATE NOT NULL,
  check_out        DATE NOT NULL,
  rooms            INT  NOT NULL CHECK (rooms BETWEEN 1 AND 5),
  guest_name       TEXT NOT NULL,
  guest_email      TEXT NOT NULL,
  amount_vnd       BIGINT NOT NULL,
  status           TEXT NOT NULL CHECK (status IN ('pending','paid','cancelled','expired')),
  strategy         TEXT NOT NULL,
  pay_attempt      INT  NOT NULL DEFAULT 1,
  last_pay_result  TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS reservations_pending ON reservations (created_at) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS reservations_email ON reservations (guest_email, created_at DESC);
`;

interface SeedHotel { id: number; name: string; city: string; stars: number; lab?: boolean }

// Invented hotels. Names and prices are made up for this exercise.
const HOTELS: SeedHotel[] = [
  { id: 1, name: "Nhà Gió Hồ Tây", city: "Hà Nội", stars: 4 },
  { id: 2, name: "Sân Mây Sơn Trà", city: "Đà Nẵng", stars: 4 },
  { id: 3, name: "Phố Đèn Lồng Inn", city: "Hội An", stars: 3 },
  { id: 4, name: "Đồi Thông Xanh", city: "Đà Lạt", stars: 3 },
  { id: 5, name: "Thềm Hương Giang", city: "Huế", stars: 4 },
  { id: 6, name: "Gành Biếc Resort", city: "Nha Trang", stars: 5 },
  { id: 7, name: "Bản Sương Lodge", city: "Sa Pa", stars: 3 },
  { id: 8, name: "Bãi Dài Garden", city: "Phú Quốc", stars: 4 },
  { id: 100, name: "Khách sạn Thử Nghiệm", city: "Phòng thí nghiệm", stars: 3, lab: true },
];

const ROOM_KINDS = [
  { k: 1, name: "Tiêu chuẩn", capacity: 2, total: 12, factor: 1.0 },
  { k: 2, name: "Gia đình", capacity: 4, total: 5, factor: 1.7 },
  { k: 3, name: "Cao cấp", capacity: 2, total: 4, factor: 2.2 },
];

export const LAB_HOTEL = 100;
export const LAB_RACE_ROOM = 1001; // used by the race experiment
export const LAB_IDEM_ROOM = 1002; // used by the double-submit experiment

function basePrice(stars: number): number {
  return [0, 0, 0, 650_000, 1_100_000, 2_400_000][stars] ?? 900_000;
}

async function setupShard(index: number): Promise<void> {
  const client = await shards[index].connect();
  try {
    await client.query("BEGIN");
    // Several replicas start at once; only one creates and seeds at a time.
    await client.query("SELECT pg_advisory_xact_lock(7100)");
    await client.query(SCHEMA);
    const { rows } = await client.query("SELECT count(*)::int AS n FROM hotels");
    if (rows[0].n === 0) {
      const start = today();
      for (const h of HOTELS.filter((h) => h.id % shards.length === index)) {
        await client.query("INSERT INTO hotels (id, name, city, stars, lab) VALUES ($1,$2,$3,$4,$5)", [
          h.id, h.name, h.city, h.stars, h.lab ?? false,
        ]);
        for (const r of ROOM_KINDS) {
          const rt = h.id * 10 + r.k;
          await client.query("INSERT INTO room_types (id, hotel_id, name, capacity) VALUES ($1,$2,$3,$4)", [
            rt, h.id, h.lab ? `Phòng thử ${r.k}` : r.name, r.capacity,
          ]);
          // One INSERT per table using generate_series, instead of 120 round trips.
          await client.query(
            `INSERT INTO room_inventory (hotel_id, room_type_id, night, total)
             SELECT $1, $2, d::date, $3 FROM generate_series($4::date, $4::date + ($5::int - 1), interval '1 day') d`,
            [h.id, rt, h.lab ? 10 : r.total, start, config.horizonDays],
          );
          // Fridays and Saturdays cost 25% more.
          await client.query(
            `INSERT INTO room_rates (room_type_id, night, price_vnd)
             SELECT $1, d::date,
                    (round($2::numeric * CASE WHEN extract(isodow FROM d) IN (5,6) THEN 1.25 ELSE 1 END / 10000) * 10000)::int
             FROM generate_series($3::date, $3::date + ($4::int - 1), interval '1 day') d`,
            [rt, Math.round(basePrice(h.stars) * r.factor), start, config.horizonDays],
          );
        }
      }
    }
    await client.query("COMMIT");
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

export async function setupAll(): Promise<void> {
  for (let i = 0; i < shards.length; i++) {
    for (let attempt = 1; ; attempt++) {
      try {
        await setupShard(i);
        break;
      } catch (e) {
        if (attempt >= 30) throw e;
        console.log(`shard ${i} not ready (${(e as Error).message}), retrying`);
        await new Promise((r) => setTimeout(r, 1000));
      }
    }
  }
}

export function horizonEnd(): string {
  return addDays(today(), config.horizonDays);
}
