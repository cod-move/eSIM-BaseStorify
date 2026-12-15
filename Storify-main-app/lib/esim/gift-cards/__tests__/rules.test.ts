import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { formatGiftCode, GIFT_CODE_ALPHABET, newGiftCode, normalizeGiftCode } from "../code";
import { balanceProblem, canCancelGift, giftChoiceFrom, giftStatusAt, parseGiftCardChoice } from "../rules";

describe("gift card codes", () => {
  it("makes 16 characters from the alphabet, shown in groups of four", () => {
    const plain = normalizeGiftCode(newGiftCode())!;
    assert.equal(plain.length, 16);
    for (const char of plain) assert.ok(GIFT_CODE_ALPHABET.includes(char), char);
    assert.match(formatGiftCode(plain), /^[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/);
  });

  it("reads a code typed in lower case, with spaces or dashes", () => {
    const plain = normalizeGiftCode(newGiftCode())!;
    const typed = ` ${formatGiftCode(plain).toLowerCase().replace(/-/g, " - ")} `;
    assert.equal(normalizeGiftCode(typed), plain);
  });

  it("refuses codes of the wrong length or with letters outside the alphabet", () => {
    assert.equal(normalizeGiftCode("ABCD-EFGH"), null);
    assert.equal(normalizeGiftCode("OOOO-OOOO-OOOO-OOOO"), null);
  });
});

describe("gift card rules", () => {
  it("takes a balance choice in whole cents only", () => {
    assert.deepEqual(parseGiftCardChoice({ kind: "balance", amount: 2000, message: " hi " }), { kind: "balance", amount: 2000, message: "hi" });
    assert.throws(() => parseGiftCardChoice({ kind: "balance", amount: 20.5 }));
    assert.throws(() => parseGiftCardChoice({ kind: "voucher" }));
  });

  it("keeps the balance within the store's range", () => {
    const range = { balanceMinMinor: 500, balanceMaxMinor: 50_000 };
    assert.equal(balanceProblem(500, range), null);
    assert.ok(balanceProblem(499, range));
    assert.ok(balanceProblem(50_001, range));
  });

  it("reads an active card past its day as expired, and only an active card can be cancelled", () => {
    const now = new Date("2026-12-15T00:00:00Z");
    const past = { status: "active" as const, expiresAt: "2026-12-14T00:00:00Z" };
    const live = { status: "active" as const, expiresAt: "2027-12-14T00:00:00Z" };
    assert.equal(giftStatusAt(past, now), "expired");
    assert.equal(canCancelGift(past, now), false);
    assert.equal(canCancelGift(live, now), true);
    assert.equal(canCancelGift({ ...live, status: "redeemed" }, now), false);
  });

  it("re-reads a choice the cart already settled", () => {
    assert.equal(giftChoiceFrom({ kind: "number" }).kind, "number");
  });
});
