import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { cdcCuts, fixedCuts, spans, MIN, MAX, AVG } from "./chunker.ts";

const hashes = (data: Uint8Array, cuts: number[]) =>
  spans(cuts).map(([a, b]) => createHash("sha256").update(data.subarray(a, b)).digest("hex"));

// Deterministic pseudo-random data, so the numbers in the README are repeatable.
function sample(n: number, seed = 7): Uint8Array {
  const out = new Uint8Array(n);
  let x = seed >>> 0;
  for (let i = 0; i < n; i++) {
    x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0;
    out[i] = x & 0xff;
  }
  return out;
}

test("chunk sizes stay within bounds and cover the data", () => {
  const data = randomBytes(8 * 1024 * 1024);
  const cuts = cdcCuts(data);
  assert.equal(cuts.at(-1), data.length);
  for (const [a, b] of spans(cuts).slice(0, -1)) {
    assert.ok(b - a >= MIN && b - a <= MAX, `chunk ${b - a}`);
  }
  const avg = data.length / cuts.length;
  assert.ok(avg > AVG * 0.6 && avg < AVG * 1.6, `average ${avg}`);
});

test("one inserted byte: CDC re-sends a chunk or two, fixed blocks re-send almost everything", () => {
  const a = sample(4 * 1024 * 1024);
  const b = new Uint8Array(a.length + 1);
  b[0] = 42;
  b.set(a, 1);
  const before = new Set(hashes(a, cdcCuts(a)));
  const after = hashes(b, cdcCuts(b));
  const cdcNew = after.filter((h) => !before.has(h)).length;
  const fBefore = new Set(hashes(a, fixedCuts(a.length)));
  const fAfter = hashes(b, fixedCuts(b.length));
  const fixedNew = fAfter.filter((h) => !fBefore.has(h)).length;
  console.log(`insert 1 byte at start of 4 MB: CDC ${cdcNew}/${after.length} new chunks, fixed ${fixedNew}/${fAfter.length}`);
  assert.ok(cdcNew <= 2);
  assert.equal(fixedNew, fAfter.length);
});

test("an edit in the middle only touches nearby chunks", () => {
  const a = sample(4 * 1024 * 1024, 99);
  const b = Uint8Array.from(a);
  b.set(new TextEncoder().encode("edited in the middle"), 2_000_000);
  const before = new Set(hashes(a, cdcCuts(a)));
  const changed = hashes(b, cdcCuts(b)).filter((h) => !before.has(h)).length;
  assert.ok(changed <= 2, `changed ${changed}`);
});

test("the browser copy of the chunker is the same file", () => {
  const here = readFileSync(new URL("./chunker.ts", import.meta.url), "utf8");
  const web = readFileSync(new URL("../../web/src/chunker.ts", import.meta.url), "utf8");
  assert.equal(web, here);
});
