import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { decode, encode, inv, mul, rebuildShard } from "./erasure.js";

test("field arithmetic: a * inv(a) = 1", () => {
  for (let a = 1; a < 256; a++) assert.equal(mul(a, inv(a)), 1);
});

test("any two of six shards may be lost", () => {
  for (const len of [1, 7, 4096, 100_003]) {
    const data = randomBytes(len);
    const shards = encode(data, 4, 2);
    assert.equal(shards.length, 6);
    for (let a = 0; a < 6; a++) {
      for (let b = a; b < 6; b++) {
        const left: (Buffer | null)[] = shards.map((s, i) => (i === a || i === b ? null : s));
        assert.deepEqual(decode(left, 4, 2, len), data, `lost ${a},${b} len ${len}`);
      }
    }
  }
});

test("three lost shards cannot be rebuilt", () => {
  const shards = encode(randomBytes(1000), 4, 2);
  assert.throws(() => decode([null, null, null, shards[3], shards[4], shards[5]], 4, 2, 1000));
});

test("a single lost shard is rebuilt byte for byte", () => {
  const data = randomBytes(5000);
  const shards = encode(data, 4, 2);
  for (let i = 0; i < 6; i++) {
    const left: (Buffer | null)[] = shards.map((s, j) => (j === i ? null : s));
    assert.deepEqual(rebuildShard(left, 4, 2, data.length, i), shards[i]);
  }
});
