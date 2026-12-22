import { test } from "node:test";
import assert from "node:assert/strict";
import { render, renderFor, smsSegments, EVENTS, CHANNELS } from "./templates.ts";
import { backoffMs, classify } from "./backoff.ts";

test("render fills variables and refuses missing ones", () => {
  assert.equal(render("Xin chào {{name}}", { name: "An" }), "Xin chào An");
  assert.throws(() => render("{{x}}", {}), /thiếu biến/);
});

test("every event has a template for each of its channels in both languages", () => {
  for (const [name, def] of Object.entries(EVENTS)) {
    for (const ch of def.channels) {
      for (const loc of ["vi", "en"]) {
        const vars = Object.fromEntries([...def.vars, "name"].map((v) => [v, "x"]));
        const t = renderFor(name, ch, loc, vars);
        assert.ok(t.body.length > 0, `${name}/${ch}/${loc}`);
      }
    }
    assert.ok(def.channels.every((c) => CHANNELS.includes(c)));
  }
});

test("SMS segments: Vietnamese text costs more", () => {
  assert.equal(smsSegments("a".repeat(160)), 1);
  assert.equal(smsSegments("a".repeat(161)), 2);
  assert.equal(smsSegments("ă".repeat(70)), 1);
  assert.equal(smsSegments("ă".repeat(71)), 2);
});

test("backoff grows, stays under the cap, and has jitter", () => {
  assert.equal(backoffMs(1, 500, 30_000, () => 0), 250);
  assert.equal(backoffMs(1, 500, 30_000, () => 1), 500);
  assert.equal(backoffMs(4, 500, 30_000, () => 1), 4000);
  assert.equal(backoffMs(20, 500, 30_000, () => 1), 30_000);
});

test("provider status codes map to the right action", () => {
  assert.equal(classify(200), "sent");
  assert.equal(classify(429), "retry");
  assert.equal(classify(503), "retry");
  assert.equal(classify(410), "invalid_token");
  assert.equal(classify(400), "failed");
});
