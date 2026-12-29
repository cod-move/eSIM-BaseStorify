import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { cartEarnsCashback, cashbackBaseMinor, cashbackMinor, cashbackOwedMinor, esimShareOf, lineEarnsCashback, offeredPercent, parsePercentBp, type CashbackOrder } from "../cashback-rules";

const PLAN = "plan-variant";
const plans = new Set([PLAN]);
const line = { variantId: PLAN, price: 100, quantity: 1 };
const baseOf = (value: CashbackOrder) => cashbackBaseMinor(value, esimShareOf(value.items, plans));
const whole = { esimMinor: 1, linesMinor: 1 };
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
    assert.equal(baseOf(order()), 10_000);
    assert.equal(baseOf(order({ storeCredit: { applied: 60, state: "spent" } })), 6000);
    assert.equal(baseOf(order({ storeCredit: null })), 0);
    assert.equal(baseOf(order({ storeCredit: { applied: 100, state: "released" } })), 0, "credit given back paid for nothing");
  });
  it("counts only the store's own eSIM lines", () => {
    assert.equal(baseOf(order({ items: [{ variantId: "case", price: 100, quantity: 1 }] })), 0, "a seller's or any other product");
    const mixed = { total: 105, shippingCost: 5, items: [{ ...line, price: 20, quantity: 2 }, { variantId: "case", price: 60, quantity: 1 }], storeCredit: { applied: 105, state: "spent" as const } };
    assert.equal(baseOf(order(mixed)), 4000, "shipping is not the eSIM's");
    assert.equal(baseOf(order({ ...mixed, storeCredit: { applied: 52.5, state: "spent" } })), 2000, "half paid with the balance");
    assert.equal(baseOf(order({ ...mixed, refundedTotal: 52.5, storeCredit: { applied: 105, refunded: 52.5, state: "spent" } })), 2000, "a refund counts in proportion");
    assert.equal(baseOf(order({ ...mixed, refundedTotal: 105, storeCredit: { applied: 105, refunded: 105, state: "spent" } })), 0);
  });
  it("shares a discount among the lines", () => {
    assert.equal(baseOf(order({ total: 50, items: [line, { variantId: "case", price: 100, quantity: 1 }], storeCredit: { applied: 50, state: "spent" } })), 2500);
  });
  it("drops what was refunded, credit first", () => {
    assert.equal(baseOf(order({ refundedTotal: 40, storeCredit: { applied: 100, refunded: 40, state: "spent" } })), 6000);
    const split = (refundedTotal: number, refunded: number) => baseOf(order({ refundedTotal, storeCredit: { applied: 60, refunded, state: "spent" } }));
    assert.equal(split(20, 20), 4000, "refunded to the balance");
    assert.equal(split(40, 0), 6000, "all of the card's part went back to the card: the balance's part stands");
    assert.equal(split(70, 0), 3000, "never more than the order keeps");
    assert.equal(split(100, 60), 0);
  });
  it("is nothing for a cancelled order", () => {
    assert.equal(baseOf(order({ status: "cancelled" })), 0);
  });
});

describe("cashbackOwedMinor", () => {
  const refunded = (amount: number) => order({ total: 33.33, items: [{ price: 33.33, quantity: 1 }], refundedTotal: amount, storeCredit: { applied: 33.33, refunded: amount, state: "spent" } });
  it("several partial refunds take back exactly what was given, never more", () => {
    const given = { amountMinor: cashbackMinor(3333, 500), percentBp: 500, ...whole, takenMinor: 0, shortMinor: 0 };
    assert.equal(given.amountMinor, 166);
    assert.equal(cashbackOwedMinor(given, refunded(0)), 0);
    for (const total of [0.07, 11.11, 11.11, 22.22, 33.33, 33.33]) given.takenMinor += cashbackOwedMinor(given, refunded(total));
    assert.equal(given.takenMinor, 166);
  });
  it("does not ask again for what was left to the admins", () => {
    assert.equal(cashbackOwedMinor({ amountMinor: 166, percentBp: 500, ...whole, takenMinor: 100, shortMinor: 66 }, refunded(33.33)), 0);
  });
  it("uses the rate it was given at", () => {
    assert.equal(cashbackOwedMinor({ amountMinor: 1000, percentBp: 1000, ...whole, takenMinor: 0, shortMinor: 0 }, order({ refundedTotal: 50, storeCredit: { applied: 100, refunded: 50, state: "spent" } })), 500);
  });
});

describe("lineEarnsCashback", () => {
  const earns = (lineAttributes?: unknown, variantId: unknown = "module") => lineEarnsCashback({ variantId, lineAttributes }, plans);
  it("is true for plans, eSIM top-ups, number eSIMs and gift cards for them", () => {
    assert.equal(earns(undefined, PLAN), true);
    assert.equal(earns({ days: 3 }, PLAN), true);
    assert.equal(earns({ topup: "quote", iccid: "1" }), true);
    assert.equal(earns({ number: { msisdn: "1" } }), true);
    assert.equal(earns({ giftCard: { kind: "plan" } }), true);
  });
  it("is false for everything else", () => {
    assert.equal(earns(), false, "a seller's product");
    assert.equal(earns(undefined, null), false);
    assert.equal(earns({ days: 3 }), false);
    assert.equal(earns({ numberTopup: { kind: "credit" } }), false);
    assert.equal(earns({ paymentFee: { method: "card" } }), false);
    assert.equal(earns({ wallet: 5000 }), false);
    assert.equal(earns({ giftCard: { kind: "balance" }, wallet: 5000 }), false);
  });
  it("a cart earns with one such line", () => {
    assert.equal(cartEarnsCashback([], plans), false);
    assert.equal(cartEarnsCashback([{ variantId: "case" }], plans), false);
    assert.equal(cartEarnsCashback([{ variantId: "case" }, { variantId: PLAN }], plans), true);
  });
});
