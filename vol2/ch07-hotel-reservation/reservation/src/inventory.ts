import type pg from "pg";
import { config, type Strategy } from "./config.js";

// The most bookings a night can take, including the overbooking allowance.
export function capFor(total: number, overbookPct = config.overbookPct): number {
  return Math.floor((total * (100 + overbookPct)) / 100);
}

export class SoldOut extends Error {
  constructor(public night: string) {
    super(`hết phòng đêm ${night}`);
  }
}
export class TooManyConflicts extends Error {
  constructor() {
    super("quá nhiều xung đột, thử lại sau");
  }
}

export interface HoldResult {
  retries: number;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// Take `rooms` rooms of one room type for every night in `nights`, inside the
// caller's open transaction. Throws SoldOut if any night is full. Four ways to
// do it; only "naive" is wrong.
export async function hold(
  c: pg.PoolClient,
  strategy: Strategy,
  hotelId: number,
  roomTypeId: number,
  nights: string[],
  rooms: number,
): Promise<HoldResult> {
  // Always touch nights in date order. Two bookings that lock rows in
  // different orders can deadlock each other.
  const sorted = [...nights].sort();
  const pct = config.overbookPct;
  switch (strategy) {
    case "naive": {
      // Read, decide, write. Between the read and the write another request can
      // read the same numbers, and both believe the last room is theirs.
      const { rows } = await c.query(
        `SELECT night, total, reserved FROM room_inventory
         WHERE hotel_id = $1 AND room_type_id = $2 AND night = ANY($3::date[]) ORDER BY night`,
        [hotelId, roomTypeId, sorted],
      );
      check(rows, sorted, rooms);
      if (config.naiveGapMs > 0) await sleep(config.naiveGapMs);
      await c.query(
        `UPDATE room_inventory SET reserved = reserved + $4
         WHERE hotel_id = $1 AND room_type_id = $2 AND night = ANY($3::date[])`,
        [hotelId, roomTypeId, sorted, rooms],
      );
      return { retries: 0 };
    }
    case "pessimistic": {
      // FOR UPDATE locks the rows until COMMIT. A second booking for the same
      // nights waits here, then reads the numbers the first one wrote.
      const { rows } = await c.query(
        `SELECT night, total, reserved FROM room_inventory
         WHERE hotel_id = $1 AND room_type_id = $2 AND night = ANY($3::date[]) ORDER BY night FOR UPDATE`,
        [hotelId, roomTypeId, sorted],
      );
      check(rows, sorted, rooms);
      await c.query(
        `UPDATE room_inventory SET reserved = reserved + $4
         WHERE hotel_id = $1 AND room_type_id = $2 AND night = ANY($3::date[])`,
        [hotelId, roomTypeId, sorted, rooms],
      );
      return { retries: 0 };
    }
    case "optimistic": {
      // No locks while reading. Each row carries a version; the write only
      // succeeds if the version is still the one we read. If someone else got
      // there first, undo to the savepoint and try again.
      for (let attempt = 0; attempt < 5; attempt++) {
        await c.query("SAVEPOINT hold");
        const { rows } = await c.query(
          `SELECT night, total, reserved, version FROM room_inventory
           WHERE hotel_id = $1 AND room_type_id = $2 AND night = ANY($3::date[]) ORDER BY night`,
          [hotelId, roomTypeId, sorted],
        );
        check(rows, sorted, rooms);
        let lost = false;
        for (const r of rows) {
          const u = await c.query(
            `UPDATE room_inventory SET reserved = reserved + $5, version = version + 1
             WHERE hotel_id = $1 AND room_type_id = $2 AND night = $3 AND version = $4`,
            [hotelId, roomTypeId, r.night, r.version, rooms],
          );
          if (u.rowCount === 0) {
            lost = true;
            break;
          }
        }
        if (!lost) {
          await c.query("RELEASE SAVEPOINT hold");
          return { retries: attempt };
        }
        await c.query("ROLLBACK TO SAVEPOINT hold");
        // A short random pause so the losers don't all collide again.
        await sleep(2 + Math.random() * 8 * (attempt + 1));
      }
      throw new TooManyConflicts();
    }
    case "atomic": {
      // Put the rule inside the UPDATE itself. PostgreSQL re-checks the WHERE
      // clause on the newest row version, so two bookings cannot both pass.
      for (const night of sorted) {
        const u = await c.query(
          `UPDATE room_inventory SET reserved = reserved + $4
           WHERE hotel_id = $1 AND room_type_id = $2 AND night = $3
             AND reserved + $4 <= floor(total * (100 + $5) / 100.0)`,
          [hotelId, roomTypeId, night, rooms, pct],
        );
        if (u.rowCount === 0) throw new SoldOut(night);
      }
      return { retries: 0 };
    }
  }
}

function check(rows: { night: string; total: number; reserved: number }[], nights: string[], rooms: number): void {
  if (rows.length !== nights.length) {
    const have = new Set(rows.map((r) => r.night));
    throw new SoldOut(nights.find((n) => !have.has(n)) ?? nights[0]);
  }
  for (const r of rows) {
    if (r.reserved + rooms > capFor(r.total)) throw new SoldOut(r.night);
  }
}

// Give rooms back when a booking is cancelled or expires.
export async function release(
  c: pg.PoolClient,
  hotelId: number,
  roomTypeId: number,
  nights: string[],
  rooms: number,
): Promise<void> {
  await c.query(
    `UPDATE room_inventory SET reserved = reserved - $4, version = version + 1
     WHERE hotel_id = $1 AND room_type_id = $2 AND night = ANY($3::date[])`,
    [hotelId, roomTypeId, [...nights].sort(), rooms],
  );
}
