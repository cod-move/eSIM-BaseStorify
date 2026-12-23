import { test } from "node:test";
import assert from "node:assert/strict";
import { SPELL_NOTICES, alertDay, balanceAlertOf, listBalanceLevel, spellNoticeDue, spellSent, spellsEndedBy } from "./balance-policy";

test("balance notices: empty at or under zero, low at or under 0.02, none above or unknown", () => {
  assert.equal(balanceAlertOf(-15), "empty");
  assert.equal(balanceAlertOf(0), "empty");
  assert.equal(balanceAlertOf(1), "low");
  assert.equal(balanceAlertOf(2), "low");
  assert.equal(balanceAlertOf(3), null);
  assert.equal(balanceAlertOf(null), null);
  assert.equal(balanceAlertOf(undefined), null);
});

test("number list: low under 0.05, empty at or under zero, unmarked when blocked or unknown", () => {
  assert.equal(listBalanceLevel(5), null);
  assert.equal(listBalanceLevel(4), "low");
  assert.equal(listBalanceLevel(1, false), "low");
  assert.equal(listBalanceLevel(0, null), "empty");
  assert.equal(listBalanceLevel(-15), "empty");
  assert.equal(listBalanceLevel(0, true), null);
  assert.equal(listBalanceLevel(null), null);
});

test("alert day is the UTC date", () => {
  assert.equal(alertDay(new Date("2026-11-20T04:00:00Z")), "2026-11-20");
});

test("a spell gets a notice on day 1 and day 3, then none", () => {
  assert.equal(spellNoticeDue(null, "2026-11-20"), true);
  const first = { startedOn: "2026-11-20", sent: 1, lastOn: "2026-11-20" };
  assert.equal(spellNoticeDue(first, "2026-11-20"), false);
  assert.equal(spellNoticeDue(first, "2026-11-21"), false);
  assert.equal(spellNoticeDue(first, "2026-11-22"), true);
  assert.equal(spellNoticeDue(first, "2026-11-30"), true);
  const second = { startedOn: "2026-11-20", sent: 2, lastOn: "2026-11-22" };
  assert.equal(spellNoticeDue(second, "2026-11-23"), false);
  assert.equal(spellNoticeDue(second, "2027-01-20"), false);
});

test("a number the old daily sender wrote to waits for its spell to end", () => {
  assert.equal(spellSent({ lastOn: "2026-11-19" }), SPELL_NOTICES);
  assert.equal(spellNoticeDue({ lastOn: "2026-11-19" }, "2026-11-25"), false);
  assert.equal(spellNoticeDue({ startedOn: null, sent: null, lastOn: null }, "2026-11-25"), true);
});

test("a reading ends the spells it is not part of", () => {
  assert.deepEqual(spellsEndedBy(null), ["low", "empty"]);
  assert.deepEqual(spellsEndedBy("low"), ["empty"]);
  assert.deepEqual(spellsEndedBy("empty"), ["low"]);
});
