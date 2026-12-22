import { test } from "node:test";
import assert from "node:assert/strict";
import { checkUrl, checkAlias } from "./validate.ts";

test("checkUrl", () => {
  assert.equal(checkUrl("https://example.com/a?b=1", []), "https://example.com/a?b=1");
  assert.throws(() => checkUrl("ftp://x.org", []));
  assert.throws(() => checkUrl("javascript:alert(1)", []));
  assert.throws(() => checkUrl("not a url", []));
  assert.throws(() => checkUrl("http://s.local:8080/abc", ["s.local:8080"]));
  assert.throws(() => checkUrl("https://x.org/" + "a".repeat(3000), []));
});

test("checkAlias", () => {
  assert.equal(checkAlias(undefined), null);
  assert.equal(checkAlias("my-link_1"), "my-link_1");
  assert.throws(() => checkAlias("ab"));
  assert.throws(() => checkAlias("có dấu"));
  assert.throws(() => checkAlias("api"));
});
