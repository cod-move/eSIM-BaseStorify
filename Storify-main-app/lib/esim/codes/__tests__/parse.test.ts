import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { MAX_CODE_LENGTH, codeHint, normalizeCode, parseCodes, shortPools } from "../parse";

describe("card codes: parseCodes", () => {
  it("takes one code per line, trimmed, skipping blank lines", () => {
    const parsed = parseCodes("  ABC-123 \r\n\n1234 5678 / PASS9\n");
    assert.deepEqual(parsed.codes, ["ABC-123", "1234 5678 / PASS9"]);
    assert.deepEqual(parsed.repeated, []);
  });

  it("reports a code repeated in the paste, ignoring case and spacing", () => {
    const parsed = parseCodes("abc 123\nABC  123\nxyz");
    assert.deepEqual(parsed.codes, ["abc 123", "xyz"]);
    assert.deepEqual(parsed.repeated, [2]);
  });

  it("refuses lines too long to be a code", () => {
    const parsed = parseCodes(`ok\n${"x".repeat(MAX_CODE_LENGTH + 1)}`);
    assert.deepEqual(parsed.codes, ["ok"]);
    assert.deepEqual(parsed.tooLong, [2]);
  });
});

describe("card codes: helpers", () => {
  it("normalizes case and inner spaces", () => {
    assert.equal(normalizeCode(" ab \t cd "), "AB CD");
  });

  it("hints with the last four characters only", () => {
    assert.equal(codeHint("1234 5678 ABCD"), "••••ABCD");
    assert.equal(codeHint("abc"), "••••");
  });

  it("finds pools that cannot cover their lines", () => {
    const wanted = new Map([["a", 2], ["b", 1], ["c", 1]]);
    const left = new Map([["a", 1], ["b", 5]]);
    assert.deepEqual(shortPools(wanted, left), ["a", "c"]);
  });
});
