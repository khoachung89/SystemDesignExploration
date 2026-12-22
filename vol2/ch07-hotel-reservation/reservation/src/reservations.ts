import type pg from "pg";
import { config, type Strategy } from "./config.js";
import { poolFor, shards, shardOf } from "./db.js";
import { nightsBetween } from "./dates.js";
import { hold, release, SoldOut, TooManyConflicts } from "./inventory.js";
import { invalidate } from "./cache.js";
import * as payment from "./payment.js";

export interface NewReservation {
  id: string;
  hotel_id: number;
  room_type_id: number;
  check_in: string;
  check_out: string;
  rooms: number;
  guest_name: string;
  guest_email: string;
}

export interface Reservation extends NewReservation {
  amount_vnd: number;
  status: "pending" | "paid" | "cancelled" | "expired";
  strategy: string;
  pay_attempt: number;
  last_pay_result: string | null;
  created_at: string;
  updated_at: string;
  shard: number;
}

export type CreateResult =
  | { kind: "created"; reservation: Reservation; retries: number; ms: number }
  | { kind: "replayed"; reservation: Reservation; ms: number }
  | { kind: "sold_out"; night: string; ms: number }
  | { kind: "conflict"; ms: number }
  | { kind: "mismatch"; ms: number };

const COLS = `id, hotel_id, room_type_id, check_in, check_out, rooms, guest_name, guest_email, amount_vnd,
  status, strategy, pay_attempt, last_pay_result, created_at, updated_at`;

function withShard(row: Omit<Reservation, "shard">): Reservation {
  return { ...row, shard: shardOf(row.hotel_id) };
}

function sameRequest(a: Reservation, b: NewReservation): boolean {
  return (
    a.hotel_id === b.hotel_id &&
    a.room_type_id === b.room_type_id &&
    a.check_in === b.check_in &&
    a.check_out === b.check_out &&
    a.rooms === b.rooms &&
    a.guest_email === b.guest_email
  );
}

async function tx<T>(pool: pg.Pool, fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    const out = await fn(c);
    await c.query("COMMIT");
    return out;
  } catch (e) {
    await c.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}

export async function create(r: NewReservation, strategy: Strategy = config.defaultStrategy): Promise<CreateResult> {
  const started = performance.now();
  const ms = () => Math.round((performance.now() - started) * 10) / 10;
  const pool = poolFor(r.hotel_id);
  const nights = nightsBetween(r.check_in, r.check_out);
  try {
    return await tx(pool, async (c) => {
      // Price first: it also proves the room type belongs to this hotel and that
      // every night is inside the bookable range.
      const price = await c.query(
        `SELECT coalesce(sum(p.price_vnd), 0)::bigint AS total, count(*)::int AS n
         FROM room_rates p JOIN room_types t ON t.id = p.room_type_id
         WHERE t.hotel_id = $1 AND p.room_type_id = $2 AND p.night = ANY($3::date[])`,
        [r.hotel_id, r.room_type_id, nights],
      );
      if (price.rows[0].n !== nights.length) throw new SoldOut(nights[0]);
      const amount = Number(price.rows[0].total) * r.rooms;

      // The idempotency step. If this id already exists, nothing is inserted
      // and we return the stored booking. If another request with the same id
      // is still inside its transaction, this INSERT waits for it to finish.
      const ins = await c.query(
        `INSERT INTO reservations (id, hotel_id, room_type_id, check_in, check_out, rooms, guest_name, guest_email,
                                   amount_vnd, status, strategy)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'pending',$10)
         ON CONFLICT (id) DO NOTHING RETURNING ${COLS}`,
        [r.id, r.hotel_id, r.room_type_id, r.check_in, r.check_out, r.rooms, r.guest_name, r.guest_email, amount, strategy],
      );
      if (ins.rowCount === 0) {
        const old = await c.query(`SELECT ${COLS} FROM reservations WHERE id = $1`, [r.id]);
        const existing = withShard(old.rows[0]);
        if (!sameRequest(existing, r)) return { kind: "mismatch", ms: ms() } as CreateResult;
        return { kind: "replayed", reservation: existing, ms: ms() } as CreateResult;
      }

      const { retries } = await hold(c, strategy, r.hotel_id, r.room_type_id, nights, r.rooms);
      return { kind: "created", reservation: withShard(ins.rows[0]), retries, ms: ms() } as CreateResult;
    }).then(async (out) => {
      if (out.kind === "created") await invalidate(r.hotel_id);
      return out;
    });
  } catch (e) {
    if (e instanceof SoldOut) return { kind: "sold_out", night: e.night, ms: ms() };
    if (e instanceof TooManyConflicts) return { kind: "conflict", ms: ms() };
    // The same id inserted on another shard can't happen (hotel decides the
    // shard), but two different hotels' requests reusing one id can.
    if ((e as { code?: string }).code === "23505") return { kind: "mismatch", ms: ms() };
    throw e;
  }
}

// A booking id says nothing about its hotel, so finding one means asking every
// shard. With many shards you would put the shard number into the id instead.
export async function find(id: string): Promise<Reservation | null> {
  const found = await Promise.all(shards.map((p) => p.query(`SELECT ${COLS} FROM reservations WHERE id = $1`, [id])));
  for (const res of found) if (res.rows[0]) return withShard(res.rows[0]);
  return null;
}

export async function list(email: string | undefined, limit: number): Promise<Reservation[]> {
  const where = email ? "WHERE guest_email = $2 AND hotel_id <> 100" : "WHERE hotel_id <> 100";
  const args = email ? [limit, email] : [limit];
  const parts = await Promise.all(
    shards.map((p) => p.query(`SELECT ${COLS} FROM reservations ${where} ORDER BY created_at DESC LIMIT $1`, args)),
  );
  return parts
    .flatMap((p) => p.rows.map(withShard))
    .sort((a, b) => (a.created_at < b.created_at ? 1 : -1))
    .slice(0, limit);
}

export type PayResult =
  | { kind: "paid"; reservation: Reservation }
  | { kind: "unknown"; reservation: Reservation; reason: string }
  | { kind: "failed"; reservation: Reservation; reason: string }
  | { kind: "too_late"; reservation: Reservation; refunded: boolean }
  | { kind: "not_payable"; reservation: Reservation };

async function setPayResult(r: Reservation, text: string, nextAttempt: boolean): Promise<Reservation> {
  const res = await poolFor(r.hotel_id).query(
    `UPDATE reservations SET last_pay_result = $2, pay_attempt = pay_attempt + $3, updated_at = now()
     WHERE id = $1 RETURNING ${COLS}`,
    [r.id, text, nextAttempt ? 1 : 0],
  );
  return withShard(res.rows[0]);
}

async function markPaid(r: Reservation): Promise<Reservation | null> {
  const res = await poolFor(r.hotel_id).query(
    `UPDATE reservations SET status = 'paid', last_pay_result = 'succeeded', updated_at = now()
     WHERE id = $1 AND status = 'pending' RETURNING ${COLS}`,
    [r.id],
  );
  return res.rows[0] ? withShard(res.rows[0]) : null;
}

export async function pay(id: string): Promise<PayResult | null> {
  const r = await find(id);
  if (!r) return null;
  if (r.status === "paid") return { kind: "paid", reservation: r };
  if (r.status !== "pending") return { kind: "not_payable", reservation: r };

  // The charge key is fixed for an attempt. After a timeout we ask again with
  // the SAME key, so the payment service can tell it's a repeat and never
  // charges twice. Only a clear "failed" moves on to a new attempt and key.
  const key = payment.chargeKey(r.id, r.pay_attempt);
  const out = await payment.charge(key, r.amount_vnd, `Chốn Nghỉ ${r.id}`);
  if (out.kind === "unknown") {
    return { kind: "unknown", reservation: await setPayResult(r, `unknown: ${out.reason}`, false), reason: out.reason };
  }
  const ch = out.charge;
  if (ch.status === "processing") {
    return { kind: "unknown", reservation: await setPayResult(r, "processing", false), reason: "processing" };
  }
  if (ch.status === "failed") {
    return {
      kind: "failed",
      reservation: await setPayResult(r, `failed: ${ch.failure_reason ?? ""}`, true),
      reason: ch.failure_reason ?? "failed",
    };
  }
  if (ch.status === "succeeded") {
    const paid = await markPaid(r);
    if (paid) return { kind: "paid", reservation: paid };
    // The booking expired while the money was moving. The guest has no room,
    // so the money goes back.
    const back = await payment.refund(key);
    const now = (await find(id))!;
    return { kind: "too_late", reservation: now, refunded: back.kind === "answer" && back.charge.status === "refunded" };
  }
  return { kind: "not_payable", reservation: r };
}

export type CancelResult =
  | { kind: "cancelled"; reservation: Reservation; refunded: boolean }
  | { kind: "not_cancellable"; reservation: Reservation };

// Move a booking out of a status that holds rooms, and give the rooms back, in
// one transaction. Returns null if someone else changed it first.
async function closeOut(r: Reservation, from: Reservation["status"][], to: "cancelled" | "expired"): Promise<Reservation | null> {
  const out = await tx(poolFor(r.hotel_id), async (c) => {
    const res = await c.query(
      `UPDATE reservations SET status = $2, updated_at = now() WHERE id = $1 AND status = ANY($3::text[]) RETURNING ${COLS}`,
      [r.id, to, from],
    );
    if (!res.rows[0]) return null;
    await release(c, r.hotel_id, r.room_type_id, nightsBetween(r.check_in, r.check_out), r.rooms);
    return withShard(res.rows[0]);
  });
  if (out) await invalidate(r.hotel_id);
  return out;
}

export async function cancel(id: string): Promise<CancelResult | null> {
  const r = await find(id);
  if (!r) return null;
  if (r.status !== "pending" && r.status !== "paid") return { kind: "not_cancellable", reservation: r };
  const done = await closeOut(r, ["pending", "paid"], "cancelled");
  if (!done) return { kind: "not_cancellable", reservation: (await find(id))! };
  let refunded = false;
  if (r.status === "paid") {
    const back = await payment.refund(payment.chargeKey(r.id, r.pay_attempt));
    refunded = back.kind === "answer" && back.charge.status === "refunded";
  }
  return { kind: "cancelled", reservation: done, refunded };
}

export interface SweepStats { checked: number; expired: number; reconciled_paid: number; skipped: number }

// Runs on every replica every few seconds. The advisory lock means only one
// replica sweeps a shard at a time; the others skip that round.
export async function sweep(ttlS = config.pendingTtlS): Promise<SweepStats> {
  const stats: SweepStats = { checked: 0, expired: 0, reconciled_paid: 0, skipped: 0 };
  for (const pool of shards) {
    const c = await pool.connect();
    let locked = false;
    try {
      locked = (await c.query("SELECT pg_try_advisory_lock(7200) AS ok")).rows[0].ok;
      if (!locked) continue;
      const { rows } = await c.query(
        `SELECT ${COLS} FROM reservations WHERE status = 'pending' AND created_at < now() - make_interval(secs => $1)
         ORDER BY created_at LIMIT 200`,
        [ttlS],
      );
      for (const row of rows) {
        const r = withShard(row);
        stats.checked++;
        // Before taking the rooms back, ask the payment service whether the
        // guest actually paid. A payment whose answer got lost must not turn
        // into "expired, but charged".
        const look = await payment.lookup(payment.chargeKey(r.id, r.pay_attempt));
        if (look.kind === "answer" && look.charge.status === "succeeded") {
          if (await markPaid(r)) stats.reconciled_paid++;
          continue;
        }
        if (look.kind === "answer" && look.charge.status === "processing") {
          stats.skipped++;
          continue;
        }
        if (look.kind === "unknown" && look.reason !== "not found") {
          stats.skipped++; // payment service unreachable: try again next round
          continue;
        }
        if (await closeOut(r, ["pending"], "expired")) stats.expired++;
      }
    } finally {
      if (locked) await c.query("SELECT pg_advisory_unlock(7200)").catch(() => {});
      c.release();
    }
  }
  return stats;
}
