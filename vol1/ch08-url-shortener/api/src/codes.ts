// Two ways to turn a long URL into a short code, plus custom aliases.
import { createHash } from "node:crypto";
import { pool } from "./db.js";
import { encode, scramble } from "./base62.js";

export type Strategy = "counter" | "hash";

export function urlHash(url: string): Buffer {
  return createHash("sha256").update(url).digest();
}

// ---- counter: a number from a sequence, scrambled, then base62 ----
// One nextval() reserves 100 numbers; this replica hands them out from memory.
let block = { next: 0n, end: 0n };
let pending: Promise<void> | null = null;
export const counterStats = { blocks: 0 };

async function refill(): Promise<void> {
  const r = await pool.query<{ v: string }>("SELECT nextval('link_counter')::text AS v");
  const start = BigInt(r.rows[0].v);
  block = { next: start, end: start + 100n };
  counterStats.blocks++;
}

export async function nextCounter(): Promise<bigint> {
  while (block.next >= block.end) {
    // Many requests may run dry at once; let one fetch the block and the rest wait on it.
    pending ??= refill().finally(() => (pending = null));
    await pending;
  }
  return block.next++;
}

export function counterCode(n: bigint): string {
  return encode(scramble(n), 7);
}

// ---- hash: first characters of a hash of the URL ----
// The same URL always gives the same first candidate. When that code is taken by a
// different URL (a collision), add a salt and hash again.
export function hashCandidate(url: string, attempt: number, length: number): string {
  const h = createHash("sha256").update(attempt === 0 ? url : `${url}#${attempt}`).digest();
  // 64 bits of the hash are plenty for up to 10 base62 characters.
  const n = h.readBigUInt64BE(0);
  return encode(n % 62n ** BigInt(length), length);
}
