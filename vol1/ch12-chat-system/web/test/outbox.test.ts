// npm test (Node 22 or newer)
import { test } from "node:test";
import assert from "node:assert/strict";
import { Outbox } from "../src/outbox.ts";

const f = (cid: string) => ({ conv: 1, cid, text: cid });

test("a message stays until its ack, however often we reconnect", () => {
  const box = new Outbox();
  box.add(f("a"));
  box.add(f("b"));
  assert.deepEqual(box.all().map((x) => x.cid), ["a", "b"]);
  assert.deepEqual(box.all().map((x) => x.cid), ["a", "b"]);
  box.done("a");
  assert.deepEqual(box.all(), [f("b")]);
  box.done("b");
  box.done("b"); // a duplicate ack is harmless
  assert.deepEqual(box.all(), []);
});
