import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { describe, it } from "node:test";
import { fakeFetch } from "@/lib/esim/providers/__tests__/helpers";
import { binanceMinor, binancePlugin, binanceReturnUrl } from "../plugins/binance";
import { IGNORED_NOTICE, type PayRequest } from "../plugins/types";

const reference = "EP0123456789ABCDEF012345";
const request: PayRequest = {
  reference,
  amountMinor: 1088,
  currency: "USD",
  subject: "eSIM Order",
  returnUrl: `https://shop.test/esim/pay/ext1?payment=${reference}&app=1`,
  notifyUrl: "https://shop.test/api/esim/pay/notify/binance",
  email: "shopper@example.test",
  name: "Ada Lovelace",
  country: "GB",
  clientIp: "203.0.113.9",
  userAgent: "Mozilla/5.0 (iPhone)",
  locale: "en",
  payerId: "u1",
  billing: { firstName: "Ada", lastName: "Lovelace", phone: "", state: "", city: "", street: "", postalCode: "" },
};
const credentials = { apiKey: "key", secretKey: "secret", currency: "USDT" };
const CREATE = "POST /binancepay/openapi/v3/order";
const QUERY = "POST /binancepay/openapi/v2/order/query";

const lookup = (data: Record<string, unknown>) =>
  binancePlugin.inquiry!.lookup(
    reference,
    credentials,
    fakeFetch({
      [QUERY]: () => ({
        body: {
          status: "SUCCESS",
          code: "000000",
          data: { merchantTradeNo: reference, prepayId: "38", currency: "USDT", orderAmount: "10.88000000", ...data },
        },
      }),
    }).fetch,
  );

describe("Binance Pay", () => {
  it("reads whole cents only", () => {
    assert.equal(binanceMinor("10.88000000"), 1088);
    assert.equal(binanceMinor("10.8"), 1080);
    assert.equal(binanceMinor("10"), 1000);
    assert.equal(binanceMinor("10.885"), null);
    assert.equal(binanceMinor(""), null);
    assert.equal(binanceMinor(undefined), null);
  });

  it("keeps one query parameter on the way back", () => {
    assert.equal(binanceReturnUrl(request.returnUrl), "https://shop.test/esim/pay/ext1?app=1");
    assert.equal(binanceReturnUrl("https://shop.test/esim/pay/ext1?payment=x"), "https://shop.test/esim/pay/ext1");
    assert.equal(binanceReturnUrl(`https://shop.test/${"a".repeat(300)}`), undefined);
  });

  it("creates a signed order and sends the shopper to Binance", async () => {
    const { fetch, sent } = fakeFetch({
      [CREATE]: () => ({ body: { status: "SUCCESS", code: "000000", data: { prepayId: "38", checkoutUrl: "https://pay.binance.com/checkout/abc" } } }),
    });
    assert.deepEqual(await binancePlugin.start(request, credentials, fetch), {
      kind: "redirect",
      url: "https://pay.binance.com/checkout/abc",
      gatewayPaymentId: "38",
    });
    const { headers, body: raw, url } = sent[0];
    assert.equal(url.host, "bpay.binanceapi.com");
    assert.match(headers["BinancePay-Nonce"], /^[a-zA-Z]{32}$/);
    assert.equal(headers["BinancePay-Certificate-SN"], "key");
    const signed = `${headers["BinancePay-Timestamp"]}\n${headers["BinancePay-Nonce"]}\n${raw}\n`;
    assert.equal(headers["BinancePay-Signature"], createHmac("sha512", "secret").update(signed).digest("hex").toUpperCase());
    const body = JSON.parse(raw ?? "{}");
    assert.equal(body.orderAmount, 10.88);
    assert.equal(body.currency, "USDT");
    assert.equal(body.merchantTradeNo, reference);
    assert.equal(body.env.terminalType, "WAP");
    assert.equal(body.webhookUrl, request.notifyUrl);
  });

  it("refuses wrong settings, other currencies and Binance's own refusals", async () => {
    const { fetch } = fakeFetch({ [CREATE]: () => ({ status: 400, body: { status: "FAIL", code: "400003", errorMessage: "Timestamp" } }) });
    await assert.rejects(binancePlugin.start(request, { currency: "USDT" }, fetch), /not configured/);
    await assert.rejects(binancePlugin.start(request, { ...credentials, currency: "BTC" }, fetch), /USDT or USDC/);
    await assert.rejects(binancePlugin.start({ ...request, currency: "EUR" }, credentials, fetch), /US dollars/);
    await assert.rejects(binancePlugin.start(request, credentials, fetch), /Timestamp \(400003\)/);
  });

  it("finds our payment in a notification, and nothing in others", () => {
    const { referenceOf } = binancePlugin.inquiry!;
    const body = (data: unknown, bizType = "PAY") => ({ bizType, bizStatus: "PAY_SUCCESS", data });
    assert.equal(referenceOf(body(JSON.stringify({ merchantTradeNo: reference }))), reference);
    assert.equal(referenceOf(body(JSON.stringify({ merchantTradeNo: "other1" }))), null);
    assert.equal(referenceOf(body(JSON.stringify({ merchantTradeNo: reference }), "PAY_REFUND")), null);
    assert.equal(referenceOf(body("{broken")), null);
  });

  it("never takes a notification at its word", () => {
    assert.equal(
      binancePlugin.readNotice({ bizType: "PAY", bizStatus: "PAY_SUCCESS", data: JSON.stringify({ merchantTradeNo: reference }) }, credentials),
      null,
    );
  });

  it("reports how the order stands at Binance", async () => {
    assert.deepEqual(await lookup({ status: "PAID" }), { reference, state: "paid", gatewayPaymentId: "38", amountMinor: 1088, currency: "USD" });
    const expired = await lookup({ status: "EXPIRED" });
    assert.equal(expired && expired !== IGNORED_NOTICE && expired.state, "expired");
    for (const status of ["INITIAL", "PENDING", "REFUNDED", "FULL_REFUNDED"]) assert.equal(await lookup({ status }), IGNORED_NOTICE);
    // Another coin is not dollars: left to the service to refuse.
    const other = await lookup({ status: "PAID", currency: "BNB" });
    assert.equal(other && other !== IGNORED_NOTICE && other.currency, "BNB");
  });

  it("does not let a paid order through without a readable amount, or about another order", async () => {
    await assert.rejects(lookup({ status: "PAID", orderAmount: undefined }), /no usable amount/);
    await assert.rejects(lookup({ status: "PAID", orderAmount: "10.885" }), /no usable amount/);
    await assert.rejects(lookup({ status: "PAID", merchantTradeNo: "EPOTHER" }), /another order/);
  });

  it("treats an order Binance does not know as not paid yet", async () => {
    const { fetch } = fakeFetch({ [QUERY]: () => ({ status: 400, body: { status: "FAIL", code: "400202", errorMessage: "ORDER_NOT_FOUND" } }) });
    assert.equal(await binancePlugin.inquiry!.lookup(reference, credentials, fetch), IGNORED_NOTICE);
  });
});
