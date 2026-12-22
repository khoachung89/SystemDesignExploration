import { randomUUID } from "node:crypto";
import { config, type Strategy } from "./config.js";
import { LAB_HOTEL, LAB_IDEM_ROOM, LAB_RACE_ROOM, poolFor } from "./db.js";
import { addDays, today } from "./dates.js";
import { capFor } from "./inventory.js";
import { create } from "./reservations.js";

// Experiments on the lab hotel, which is hidden from search. Each run first
// puts the lab rows back into a known state.

function pct(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  return sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))];
}

export interface RaceReport {
  strategy: Strategy;
  requests: number;
  rooms_left_before: number;
  nights: number;
  succeeded: number;
  sold_out: number;
  gave_up: number;
  retries: number;
  cap: number;
  reserved_after: number;
  oversold: number;
  ms_total: number;
  ms_p50: number;
  ms_p95: number;
}

export async function race(strategy: Strategy, requests: number, roomsLeft: number, nights: number): Promise<RaceReport> {
  const pool = poolFor(LAB_HOTEL);
  const from = addDays(today(), 30);
  const to = addDays(from, nights);
  const { rows } = await pool.query(
    "SELECT total FROM room_inventory WHERE hotel_id = $1 AND room_type_id = $2 AND night = $3",
    [LAB_HOTEL, LAB_RACE_ROOM, from],
  );
  const total: number = rows[0].total;
  const cap = capFor(total);
  // Reset: no lab bookings, and exactly `roomsLeft` sellable rooms on each night.
  await pool.query("DELETE FROM reservations WHERE hotel_id = $1 AND room_type_id = $2", [LAB_HOTEL, LAB_RACE_ROOM]);
  await pool.query(
    `UPDATE room_inventory SET reserved = $3, version = 0
     WHERE hotel_id = $1 AND room_type_id = $2 AND night >= $4 AND night < $5`,
    [LAB_HOTEL, LAB_RACE_ROOM, Math.max(0, cap - roomsLeft), from, to],
  );

  const started = performance.now();
  const results = await Promise.all(
    Array.from({ length: requests }, (_, i) =>
      create(
        {
          id: randomUUID(),
          hotel_id: LAB_HOTEL,
          room_type_id: LAB_RACE_ROOM,
          check_in: from,
          check_out: to,
          rooms: 1,
          guest_name: `Khách thử ${i + 1}`,
          guest_email: `race${i + 1}@example.test`,
        },
        strategy,
      ),
    ),
  );
  const msTotal = Math.round(performance.now() - started);
  const after = await pool.query(
    `SELECT max(reserved)::int AS r FROM room_inventory
     WHERE hotel_id = $1 AND room_type_id = $2 AND night >= $3 AND night < $4`,
    [LAB_HOTEL, LAB_RACE_ROOM, from, to],
  );
  const reservedAfter: number = after.rows[0].r;
  const lat = results.map((r) => r.ms).sort((a, b) => a - b);
  return {
    strategy,
    requests,
    rooms_left_before: roomsLeft,
    nights,
    succeeded: results.filter((r) => r.kind === "created").length,
    sold_out: results.filter((r) => r.kind === "sold_out").length,
    gave_up: results.filter((r) => r.kind === "conflict").length,
    retries: results.reduce((s, r) => s + (r.kind === "created" ? r.retries : 0), 0),
    cap,
    reserved_after: reservedAfter,
    oversold: Math.max(0, reservedAfter - cap),
    ms_total: msTotal,
    ms_p50: pct(lat, 50),
    ms_p95: pct(lat, 95),
  };
}

export interface DoubleSubmitReport {
  reservation_id: string;
  copies: number;
  created: number;
  replayed: number;
  reserved_before: number;
  reserved_after: number;
  bookings_with_this_id: number;
}

// The guest's browser sends the same booking several times at once (double
// click, a retry after a slow network, a refresh). All copies share one id.
export async function doubleSubmit(copies: number): Promise<DoubleSubmitReport> {
  const pool = poolFor(LAB_HOTEL);
  const night = addDays(today(), 31);
  const before = await pool.query(
    "SELECT reserved FROM room_inventory WHERE hotel_id = $1 AND room_type_id = $2 AND night = $3",
    [LAB_HOTEL, LAB_IDEM_ROOM, night],
  );
  // Keep the room type from filling up after many runs.
  if (before.rows[0].reserved > 5) {
    await pool.query("DELETE FROM reservations WHERE hotel_id = $1 AND room_type_id = $2", [LAB_HOTEL, LAB_IDEM_ROOM]);
    await pool.query("UPDATE room_inventory SET reserved = 0 WHERE hotel_id = $1 AND room_type_id = $2", [LAB_HOTEL, LAB_IDEM_ROOM]);
    before.rows[0].reserved = 0;
  }
  const id = randomUUID();
  const req = {
    id,
    hotel_id: LAB_HOTEL,
    room_type_id: LAB_IDEM_ROOM,
    check_in: night,
    check_out: addDays(night, 1),
    rooms: 1,
    guest_name: "Khách bấm nhiều lần",
    guest_email: "double@example.test",
  };
  const results = await Promise.all(Array.from({ length: copies }, () => create(req, config.defaultStrategy)));
  const after = await pool.query(
    "SELECT reserved FROM room_inventory WHERE hotel_id = $1 AND room_type_id = $2 AND night = $3",
    [LAB_HOTEL, LAB_IDEM_ROOM, night],
  );
  const n = await pool.query("SELECT count(*)::int AS n FROM reservations WHERE id = $1", [id]);
  return {
    reservation_id: id,
    copies,
    created: results.filter((r) => r.kind === "created").length,
    replayed: results.filter((r) => r.kind === "replayed").length,
    reserved_before: before.rows[0].reserved,
    reserved_after: after.rows[0].reserved,
    bookings_with_this_id: n.rows[0].n,
  };
}
