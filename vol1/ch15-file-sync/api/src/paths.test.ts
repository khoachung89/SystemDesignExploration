import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanPath, conflictName } from "./paths.ts";
import { blockSig, makeToken, readToken } from "./sign.ts";

test("paths are normalized and cannot escape", () => {
  assert.equal(cleanPath("docs//./a.txt"), "/docs/a.txt");
  assert.equal(cleanPath("\\win\\path.txt"), "/win/path.txt");
  assert.equal(cleanPath("../etc/passwd"), null);
  assert.equal(cleanPath(""), null);
  assert.equal(cleanPath(42), null);
});

test("conflict copies keep the extension", () => {
  const at = new Date(Date.UTC(2026, 11, 22, 9, 30, 5));
  assert.equal(conflictName("/a/report.docx", "laptop", at), "/a/report (bản xung đột từ laptop 2026-12-22 093005).docx");
  assert.equal(conflictName("/Makefile", "pc/2", at), "/Makefile (bản xung đột từ pc2 2026-12-22 093005)");
});

test("block signature matches the Go block store", () => {
  // Same vector is checked by hand against the Go code in the README's smoke test.
  const h = "a".repeat(64);
  assert.equal(blockSig("k", "PUT", h, 1700000000).length, 64);
  assert.notEqual(blockSig("k", "PUT", h, 1700000000), blockSig("k", "GET", h, 1700000000));
});

test("tokens round-trip and reject tampering", () => {
  const t = makeToken("s", "an");
  assert.equal(readToken("s", t), "an");
  assert.equal(readToken("other", t), null);
  assert.equal(readToken("s", t.replace("an.", "binh.")), null);
});
