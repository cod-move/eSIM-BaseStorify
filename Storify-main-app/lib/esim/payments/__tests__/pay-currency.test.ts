import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { convertMinor, currenciesFor, initialPayCurrency, perUsdOf, pickPayCurrency, type PayCurrencyOffer } from "../pay-currency";

const offer: PayCurrencyOffer = {
  defaultCurrency: "EUR",
  currencies: [
    { code: "EUR", perUsd: perUsdOf(1.17, 2), methods: ["stripe", "airwallex"] },
    { code: "CNY", perUsd: perUsdOf(0.14, 0), methods: ["redeepay"] },
  ],
};

describe("paying in another currency", () => {
  it("converts at the rate plus the markup, rounding up to the cent", () => {
    // 10.00 USD at 1 EUR = 1.17 USD, plus 2%: 8.7179… → 8.72 EUR.
    assert.equal(convertMinor(1000, perUsdOf(1.17, 2)), 872);
    assert.equal(convertMinor(1000, 1), 1000);
    assert.equal(convertMinor(1000, perUsdOf(0.14, 0)), 7143);
  });

  it("takes the currency asked for only when it is offered for the method", () => {
    assert.equal(pickPayCurrency("eur", "stripe", offer)?.code, "EUR");
    assert.equal(pickPayCurrency("EUR", "redeepay", offer), null);
    assert.equal(pickPayCurrency("USD", "stripe", offer), null);
    assert.equal(pickPayCurrency("GBP", "stripe", offer), null);
    assert.equal(pickPayCurrency("EUR", "stripe", null), null);
  });

  it("starts from the shopper's pick, else the default, else USD", () => {
    assert.equal(initialPayCurrency(null, "stripe", offer), "EUR");
    assert.equal(initialPayCurrency("USD", "stripe", offer), "USD");
    assert.equal(initialPayCurrency("CNY", "redeepay", offer), "CNY");
    assert.equal(initialPayCurrency(null, "redeepay", offer), "USD");
    assert.equal(initialPayCurrency("EUR", "bepusdt", offer), "USD");
  });

  it("lists USD first, then what the method takes", () => {
    assert.deepEqual(currenciesFor("stripe", offer), ["USD", "EUR"]);
    assert.deepEqual(currenciesFor("bepusdt", offer), ["USD"]);
  });
});
