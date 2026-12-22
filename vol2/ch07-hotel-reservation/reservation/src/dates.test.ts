import { test } from "node:test";
import assert from "node:assert/strict";
import { addDays, isDate, nightsBetween } from "./dates.js";
import { capFor } from "./inventory.js";

test("nights are check-in inclusive, check-out exclusive", () => {
  assert.deepEqual(nightsBetween("2027-01-30", "2027-02-02"), ["2027-01-30", "2027-01-31", "2027-02-01"]);
  assert.deepEqual(nightsBetween("2027-01-10", "2027-01-10"), []);
});

test("date parsing", () => {
  assert.equal(isDate("2027-02-29"), false);
  assert.equal(isDate("2028-02-29"), true);
  assert.equal(isDate("2027-1-5"), false);
  assert.equal(addDays("2027-12-31", 1), "2028-01-01");
});

test("overbooking cap rounds down", () => {
  assert.equal(capFor(10, 10), 11);
  assert.equal(capFor(4, 10), 4);
  assert.equal(capFor(12, 10), 13);
  assert.equal(capFor(5, 0), 5);
});
