import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { refundAmount, unitRefundAllocation } from "../refund-amount";

describe("refundAmount", () => {
  it("refunds what was paid for the failed units, discount spread in proportion", () => {
    // Lines: 2 × 4.99 + 1 × 9.99 = 19.97; a coupon brought the total to 15.97.
    const items = [{ price: 4.99, quantity: 2 }, { price: 9.99, quantity: 1 }];
    assert.equal(refundAmount({ total: 15.97, items, units: [0], refundable: 15.97 }), 3.99);
    assert.equal(refundAmount({ total: 15.97, items, units: [1], refundable: 15.97 }), 7.98);
  });

  it("refunds everything left when every unit failed", () => {
    const items = [{ price: 4.99, quantity: 2 }];
    assert.equal(refundAmount({ total: 9.98, items, units: [0, 0], refundable: 9.98 }), 9.98);
  });

  it("never exceeds what is still refundable", () => {
    const items = [{ price: 4.99, quantity: 1 }, { price: 9.99, quantity: 1 }];
    assert.equal(refundAmount({ total: 14.98, items, units: [1], refundable: 5 }), 5);
    assert.equal(refundAmount({ total: 14.98, items, units: [1], refundable: 0 }), 0);
  });
});

describe("unitRefundAllocation", () => {
  // Weights in proportion, cents exact: the same contract as allocateMoney.
  const split = (amount: number, weights: number[]) => {
    const sum = weights.reduce((a, b) => a + b, 0);
    const cents = weights.map((w) => Math.floor((amount * 100 * w) / sum));
    cents[cents.length - 1] += Math.round(amount * 100) - cents.reduce((a, b) => a + b, 0);
    return cents.map((c) => c / 100);
  };
  const items = [
    { price: 10, vendorId: "platform" },
    { price: 5, vendorId: "shop" },
  ];

  it("leaves a single-seller order to the proportional rule", () => {
    assert.equal(unitRefundAllocation({ amount: 10, items: [{ price: 10, vendorId: "a" }, { price: 3, vendorId: "a" }], units: [0] }, split), null);
  });

  it("puts a merchant's failed code on the merchant alone", () => {
    assert.deepEqual(unitRefundAllocation({ amount: 4.5, items, units: [1] }, split), [{ vendorId: "shop", merchandise: 4.5, shipping: 0, tax: 0, duty: 0 }]);
  });

  it("splits units of two sellers by line price, summing to the amount", () => {
    const shares = unitRefundAllocation({ amount: 14.99, items, units: [0, 1] }, split)!;
    assert.equal(shares.length, 2);
    assert.equal(Math.round(shares.reduce((sum, share) => sum + share.merchandise, 0) * 100), 1499);
    assert.ok(shares[0].merchandise > shares[1].merchandise);
  });

  it("weighs a part of a line by its own price", () => {
    assert.deepEqual(unitRefundAllocation({ amount: 2, items, units: [], parts: [{ lineIndex: 0, minor: 200 }] }, split), [
      { vendorId: "platform", merchandise: 2, shipping: 0, tax: 0, duty: 0 },
    ]);
  });
});
