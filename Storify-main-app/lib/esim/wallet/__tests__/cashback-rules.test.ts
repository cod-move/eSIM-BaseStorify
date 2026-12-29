import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { cartEarnsCashback, cashbackBaseMinor, cashbackMinor, cashbackOwedMinor, offeredPercent, parsePercentBp, type CashbackOrder } from "../cashback-rules";

const line = { price: 100, quantity: 1 };
const order = (over: Partial<CashbackOrder> = {}): CashbackOrder => ({
  status: "processing",
  total: 100,
  items: [line],
  storeCredit: { applied: 100, state: "spent" },
  ...over,
});

describe("the offer", () => {
  it("is nothing while switched off or at zero", () => {
    assert.equal(offeredPercent(null), null);
    assert.equal(offeredPercent({ enabled: false, percentBp: 500 }), null);
    assert.equal(offeredPercent({ enabled: true, percentBp: 0 }), null);
    assert.equal(offeredPercent({ enabled: true, percentBp: 500 }), 5);
    assert.equal(offeredPercent({ enabled: true, percentBp: 250 }), 2.5);
  });
  it("reads a typed percentage without floating point", () => {
    assert.equal(parsePercentBp("5"), 500);
    assert.equal(parsePercentBp("2.5"), 250);
    assert.equal(parsePercentBp("0,29"), 29);
    assert.equal(parsePercentBp("50"), 5000);
    for (const bad of ["", "0", "50.01", "1.234", "-1", "abc"]) assert.equal(parsePercentBp(bad), null, bad);
  });
});

describe("cashbackMinor", () => {
  it("rounds down to the cent", () => {
    assert.equal(cashbackMinor(1999, 500), 99, "99.95 cents");
    assert.equal(cashbackMinor(19, 500), 0);
    assert.equal(cashbackMinor(2000, 500), 100);
    assert.equal(cashbackMinor(10_000, 29), 29, "0.29% of 100.00 is exactly 0.29");
    assert.equal(cashbackMinor(100_000_000_000_001, 5000), 50_000_000_000_000, "exact beyond what a float product holds");
  });
});

describe("cashbackBaseMinor", () => {
  it("counts only what the balance paid", () => {
    assert.equal(cashbackBaseMinor(order()), 10_000);
    assert.equal(cashbackBaseMinor(order({ storeCredit: { applied: 60, state: "spent" } })), 6000);
    assert.equal(cashbackBaseMinor(order({ storeCredit: null })), 0);
    assert.equal(cashbackBaseMinor(order({ storeCredit: { applied: 100, state: "released" } })), 0, "credit given back paid for nothing");
  });
  it("leaves out money that is still the shopper's: top-ups and balance gift cards", () => {
    assert.equal(cashbackBaseMinor(order({ items: [{ ...line, lineAttributes: { wallet: 10_000 } }] })), 0);
    const mixed = { items: [{ price: 50, quantity: 1, lineAttributes: { wallet: 5000 } }, { price: 50, quantity: 1 }] };
    assert.equal(cashbackBaseMinor(order(mixed)), 5000);
    assert.equal(cashbackBaseMinor(order({ ...mixed, refundedTotal: 50, storeCredit: { applied: 100, refunded: 50, state: "spent" } })), 0, "the other line refunded");
  });
  it("drops what was refunded, credit first", () => {
    assert.equal(cashbackBaseMinor(order({ refundedTotal: 40, storeCredit: { applied: 100, refunded: 40, state: "spent" } })), 6000);
    const split = (refundedTotal: number, refunded: number) => cashbackBaseMinor(order({ refundedTotal, storeCredit: { applied: 60, refunded, state: "spent" } }));
    assert.equal(split(20, 20), 4000, "refunded to the balance");
    assert.equal(split(40, 0), 6000, "all of the card's part went back to the card: the balance's part stands");
    assert.equal(split(70, 0), 3000, "never more than the order keeps");
    assert.equal(split(100, 60), 0);
  });
  it("is nothing for a cancelled order", () => {
    assert.equal(cashbackBaseMinor(order({ status: "cancelled" })), 0);
  });
});

describe("cashbackOwedMinor", () => {
  const refunded = (amount: number) => order({ total: 33.33, items: [{ price: 33.33, quantity: 1 }], refundedTotal: amount, storeCredit: { applied: 33.33, refunded: amount, state: "spent" } });
  it("several partial refunds take back exactly what was given, never more", () => {
    const given = { amountMinor: cashbackMinor(3333, 500), percentBp: 500, takenMinor: 0, shortMinor: 0 };
    assert.equal(given.amountMinor, 166);
    assert.equal(cashbackOwedMinor(given, refunded(0)), 0);
    for (const total of [0.07, 11.11, 11.11, 22.22, 33.33, 33.33]) given.takenMinor += cashbackOwedMinor(given, refunded(total));
    assert.equal(given.takenMinor, 166);
  });
  it("does not ask again for what was left to the admins", () => {
    assert.equal(cashbackOwedMinor({ amountMinor: 166, percentBp: 500, takenMinor: 100, shortMinor: 66 }, refunded(33.33)), 0);
  });
  it("uses the rate it was given at", () => {
    assert.equal(cashbackOwedMinor({ amountMinor: 1000, percentBp: 1000, takenMinor: 0, shortMinor: 0 }, order({ refundedTotal: 50, storeCredit: { applied: 100, refunded: 50, state: "spent" } })), 500);
  });
});

describe("cartEarnsCashback", () => {
  it("is false for top-ups and balance gift cards alone, whatever fee line is with them", () => {
    assert.equal(cartEarnsCashback([]), false);
    assert.equal(cartEarnsCashback([{ lineAttributes: { wallet: 5000 } }]), false);
    assert.equal(cartEarnsCashback([{ lineAttributes: { wallet: 5000 } }, { lineAttributes: { paymentFee: { method: "card" } } }]), false);
    assert.equal(cartEarnsCashback([{ lineAttributes: { wallet: 5000 } }, {}]), true);
  });
});
