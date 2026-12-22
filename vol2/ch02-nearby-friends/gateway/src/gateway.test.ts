import { test } from "node:test";
import assert from "node:assert/strict";
import { distanceM, validLatLng } from "./geo.ts";
import { Ring } from "./ring.ts";
import { makeToken, readToken } from "./token.ts";

test("distance: Hoàn Kiếm lake to West Lake is under 4 km", () => {
  const d = distanceM(21.0287, 105.8523, 21.0545, 105.8261);
  assert.ok(d > 3_500 && d < 4_000, String(d));
  assert.equal(distanceM(21, 105, 21, 105), 0);
});

test("lat/lng validation", () => {
  assert.ok(validLatLng(21, 105.8));
  assert.ok(!validLatLng(91, 0));
  assert.ok(!validLatLng("21", 105));
  assert.ok(!validLatLng(Number.NaN, 1));
});

test("ring spreads channels and adding a node moves about 1/3", () => {
  const two = new Ring([{ key: "a", node: "a" }, { key: "b", node: "b" }]);
  const three = new Ring([{ key: "a", node: "a" }, { key: "b", node: "b" }, { key: "c", node: "c" }]);
  let moved = 0;
  const count: Record<string, number> = {};
  for (let i = 0; i < 9000; i++) {
    const ch = `user:${i}`;
    count[two.get(ch)] = (count[two.get(ch)] ?? 0) + 1;
    if (two.get(ch) !== three.get(ch)) {
      moved++;
      assert.equal(three.get(ch), "c", "only moves onto the new node");
    }
  }
  assert.ok(count.a > 3500 && count.b > 3500, JSON.stringify(count));
  assert.ok(moved > 2200 && moved < 3800, String(moved));
});

test("tokens", () => {
  const t = makeToken(42, "s");
  assert.equal(readToken(t, "s"), 42);
  assert.equal(readToken(t, "other"), null);
  assert.equal(readToken(t.replace("42.", "43."), "s"), null);
  assert.equal(readToken(makeToken(42, "s", -10), "s"), null);
  assert.equal(readToken("junk", "s"), null);
});
