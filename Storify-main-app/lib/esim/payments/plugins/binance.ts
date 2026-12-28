import { createHmac, randomInt } from "node:crypto";
import { requestJson, type FetchLike } from "@/lib/esim/providers/http";
import {
  IGNORED_NOTICE,
  PaymentPluginError,
  type Credentials,
  type InquiryCapability,
  type PayNotice,
  type PayRequest,
  type PayStart,
  type PaymentPlugin,
} from "./types";

/**
 * Binance Pay for merchants (https://developers.binance.com/docs/binance-pay):
 * POST /binancepay/openapi/v3/order with our reference as merchantTradeNo,
 * and the shopper goes to Binance's own page (QR code, or the Binance app).
 *
 * The amount is asked for in USDT or USDC, one coin to the dollar: the coin
 * amount is then exactly the order's, with no rate in between to disagree on.
 *
 * Every call is signed: the upper-case hex HMAC-SHA512 of timestamp, nonce
 * and body, each followed by a line feed. Binance refuses a call whose
 * timestamp is over a second off, so the server's clock must be in step.
 *
 * A notification is only a hint to look: how the payment stands is asked of
 * Binance (order/query) before anything is settled, so a forged one does
 * nothing. The sweep asks too, for the notifications that never came.
 *
 * Credentials: apiKey and secretKey (secrets); optional currency, USDT (the
 * default) or USDC.
 */

const HOST = "https://bpay.binanceapi.com";
const COINS = ["USDT", "USDC"];
/** Our try references (service.ts `newPaymentReference`). */
const REFERENCE = /^EP[0-9A-F]{16,30}$/;
const MOBILE = /Mobile|Android|iPhone|iPad|iPod/i;
const LETTERS = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";
const SUCCESS = "000000";
const ORDER_NOT_FOUND = "400202";
const MAX_URL = 256;

const text = (value: unknown) => (typeof value === "string" ? value : "");
const record = (value: unknown) => (value && typeof value === "object" && !Array.isArray(value) ? value : {}) as Record<string, unknown>;

export function binanceSignature(timestamp: string, nonce: string, body: string, secretKey: string): string {
  return createHmac("sha512", secretKey).update(`${timestamp}\n${nonce}\n${body}\n`, "utf8").digest("hex").toUpperCase();
}

/** Binance's decimal ("10.88000000") to cents; null when it is not a whole number of cents. */
export function binanceMinor(value: unknown): number | null {
  const match = /^(\d+)(?:\.(\d{1,2})(0*))?$/.exec(typeof value === "number" ? String(value) : text(value).trim());
  if (!match) return null;
  return Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0"));
}

/** The way back, as Binance takes it: at most 256 characters and one query parameter (ours names the try, which the page does not need). */
export function binanceReturnUrl(returnUrl: string): string | undefined {
  const url = new URL(returnUrl);
  url.search = url.searchParams.get("app") === "1" ? "?app=1" : "";
  return url.toString().length <= MAX_URL ? url.toString() : undefined;
}

async function call(path: string, payload: Record<string, unknown>, credentials: Credentials, fetcher: FetchLike, timeoutMs?: number) {
  const timestamp = String(Date.now());
  const nonce = Array.from({ length: 32 }, () => LETTERS[randomInt(LETTERS.length)]).join("");
  const { body } = await requestJson(fetcher, {
    method: "POST",
    url: `${HOST}/binancepay/openapi/${path}`,
    headers: {
      "BinancePay-Timestamp": timestamp,
      "BinancePay-Nonce": nonce,
      "BinancePay-Certificate-SN": credentials.apiKey.trim(),
      // requestJson sends JSON.stringify of the same payload: the very bytes signed here.
      "BinancePay-Signature": binanceSignature(timestamp, nonce, JSON.stringify(payload), credentials.secretKey.trim()),
    },
    body: payload,
    timeoutMs,
  });
  return { ok: body.status === "SUCCESS" && body.code === SUCCESS, code: String(body.code ?? ""), message: text(body.errorMessage), data: record(body.data) };
}

const STATES: Record<string, PayNotice["state"]> = { PAID: "paid", EXPIRED: "expired", CANCELED: "failed", ERROR: "failed" };

const inquiry: InquiryCapability = {
  referenceOf(body) {
    if (body.bizType !== "PAY") return null;
    // `data` is JSON inside the JSON.
    let data: Record<string, unknown>;
    try {
      data = record(typeof body.data === "string" ? JSON.parse(body.data) : body.data);
    } catch {
      return null;
    }
    const reference = text(data.merchantTradeNo);
    return REFERENCE.test(reference) ? reference : null;
  },

  async lookup(reference, credentials, fetcher) {
    if (!credentials.apiKey || !credentials.secretKey) return null;
    const { ok, code, message, data } = await call("v2/order/query", { merchantTradeNo: reference }, credentials, fetcher, 10_000);
    if (!ok) {
      if (code === ORDER_NOT_FOUND) return IGNORED_NOTICE;
      throw new PaymentPluginError(`Binance Pay: ${message || "the order could not be asked about"} (${code})`);
    }
    if (data.merchantTradeNo !== reference) throw new PaymentPluginError("Binance Pay answered about another order");
    // Not paid yet, or already sent back by hand: nothing to record.
    const state = STATES[text(data.status)];
    if (!state) return IGNORED_NOTICE;
    const amountMinor = binanceMinor(data.orderAmount);
    const coin = text(data.currency).toUpperCase();
    // An amount left out would pass as the right one: never let a paid order through unread.
    if (state === "paid" && (amountMinor === null || !coin)) throw new PaymentPluginError(`Binance Pay gave no usable amount for ${reference}`);
    return {
      reference,
      state,
      gatewayPaymentId: text(data.prepayId) || undefined,
      amountMinor,
      currency: COINS.includes(coin) ? "USD" : coin || null,
    };
  },
};

export const binancePlugin: PaymentPlugin = {
  code: "binance",
  credentialKeys: ["apiKey", "secretKey", "currency"],
  secretKeys: ["apiKey", "secretKey"],
  currencies: ["USD"],
  inquiry,
  acknowledge: { accepted: '{"returnCode":"SUCCESS","returnMessage":null}', rejected: '{"returnCode":"FAIL","returnMessage":"not accepted"}' },

  async start(request: PayRequest, credentials: Credentials, fetcher: FetchLike): Promise<PayStart> {
    if (!credentials.apiKey || !credentials.secretKey) throw new PaymentPluginError("Binance Pay is not configured");
    const currency = (credentials.currency || "USDT").trim().toUpperCase();
    if (!COINS.includes(currency)) throw new PaymentPluginError("Binance Pay: the currency setting must be USDT or USDC");
    if (request.currency.toUpperCase() !== "USD") throw new PaymentPluginError("Binance Pay takes payments in US dollars only");
    const back = binanceReturnUrl(request.returnUrl);
    const { ok, code, message, data } = await call(
      "v3/order",
      {
        env: { terminalType: MOBILE.test(request.userAgent) ? "WAP" : "WEB" },
        merchantTradeNo: request.reference,
        orderAmount: request.amountMinor / 100,
        currency,
        description: request.subject,
        // "02": virtual goods; "Z000": others.
        goodsDetails: [{ goodsType: "02", goodsCategory: "Z000", referenceGoodsId: request.reference, goodsName: request.subject }],
        ...(back ? { returnUrl: back, cancelUrl: back } : {}),
        webhookUrl: request.notifyUrl,
      },
      credentials,
      fetcher,
    );
    const url = text(data.checkoutUrl);
    if (!ok || !url.startsWith("https://")) throw new PaymentPluginError(`Binance Pay: ${message || "the payment could not be created"} (${code})`);
    return { kind: "redirect", url, gatewayPaymentId: text(data.prepayId) || undefined };
  },

  /** Never taken at its word: see `inquiry`. */
  readNotice: () => null,
};
