import { test } from "node:test";
import assert from "node:assert/strict";
import { encode, decode, scramble, unscramble, SPACE } from "./base62.ts";

test("encode/decode round trip", () => {
  for (const n of [0n, 1n, 61n, 62n, 3843n, 123456789n, SPACE - 1n]) {
    assert.equal(decode(encode(n)), n);
  }
  assert.equal(encode(0n, 7), "0000000");
  assert.equal(encode(61n), "Z");
  assert.equal(encode(62n), "10");
  assert.equal(encode(SPACE - 1n).length, 7);
});

test("the example in the README is what the code produces", () => {
  assert.equal(encode(scramble(4217n), 7), "b4u5L61");
});

test("scramble is a bijection that hides order", () => {
  const seen = new Set<bigint>();
  for (let i = 1n; i <= 20000n; i++) {
    const c = scramble(i);
    assert.ok(c < SPACE);
    assert.equal(unscramble(c), i);
    assert.ok(!seen.has(c));
    seen.add(c);
  }
  // Neighbours land far apart.
  const d = scramble(2n) > scramble(1n) ? scramble(2n) - scramble(1n) : scramble(1n) - scramble(2n);
  assert.ok(d > 1_000_000n);
});
