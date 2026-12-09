/**
 * Paying in another currency (PAY): the store keeps every order, balance and
 * ledger line in its own currency (USD); the shopper may pay through an eSIM
 * gateway in another the admin switched on. The amount is converted at the
 * stored rate plus a markup, rounded up to the cent, and the rate is kept on
 * the payment. Pure, so the arithmetic is tested on its own and the checkout
 * page shows the very amount the gateway will be asked for.
 */

/** The currencies the store's books are in: never converted. */
export const BASE_CURRENCY = "USD";

/**
 * Currencies a shopper can be offered: the ones the card gateways' plugins
 * take (all with cents) and the ECB publishes a rate for.
 */
export const PAY_CURRENCY_CHOICES = ["USD", "EUR", "GBP", "HKD", "CNY", "SGD", "AUD", "CAD", "NZD", "CHF"] as const;

export interface PayCurrencySettings {
  /** Offered besides USD, in the admin's order. */
  enabled: string[];
  /** Selected at checkout until the shopper picks another. */
  defaultCurrency: string;
  /** Added to the converted amount against rate swings and the gateway's conversion fees. */
  markupPercent: number;
}

/** One currency a shopper can pick: how many units one US dollar comes to, markup included. */
export interface PayCurrencyOption {
  code: string;
  perUsd: number;
  /** The eSIM methods that can take it. */
  methods: string[];
}

export interface PayCurrencyOffer {
  defaultCurrency: string;
  /** Every currency but USD; USD is always payable. */
  currencies: PayCurrencyOption[];
}

/** One US dollar in the currency, markup included: what the shopper's amount is multiplied by. */
export function perUsdOf(usdPerUnit: number, markupPercent: number): number {
  return (1 / usdPerUnit) * (1 + markupPercent / 100);
}

/** A store-currency amount (cents) in the currency, rounded up to its cent. */
export function convertMinor(baseMinor: number, perUsd: number): number {
  // Rounding noise (10.000000001) must not add a cent.
  return Math.ceil(Number((baseMinor * perUsd).toFixed(6)));
}

/**
 * The currency a payment is taken in: the one asked for when it is offered
 * and the method takes it, else USD.
 */
export function pickPayCurrency(requested: string | null | undefined, method: string | null | undefined, offer: PayCurrencyOffer | null): PayCurrencyOption | null {
  const code = String(requested || "").toUpperCase();
  if (!offer || !method || !code || code === BASE_CURRENCY) return null;
  return offer.currencies.find((option) => option.code === code && option.methods.includes(method)) ?? null;
}

/** The currency a page selects first: the shopper's last pick, else the admin's default, when the method takes it. */
export function initialPayCurrency(saved: string | null | undefined, method: string | null | undefined, offer: PayCurrencyOffer | null): string {
  for (const code of [saved, offer?.defaultCurrency]) {
    if (String(code || "").toUpperCase() === BASE_CURRENCY) return BASE_CURRENCY;
    const picked = pickPayCurrency(code, method, offer);
    if (picked) return picked.code;
  }
  return BASE_CURRENCY;
}

/** The currencies one method can be paid in, USD first. */
export function currenciesFor(method: string | null | undefined, offer: PayCurrencyOffer | null): string[] {
  if (!method || !offer) return [BASE_CURRENCY];
  return [BASE_CURRENCY, ...offer.currencies.filter((option) => option.methods.includes(method)).map((option) => option.code)];
}

/** Where the web checkout keeps the shopper's pick, for the server to read when it starts the payment. */
export const PAY_CURRENCY_COOKIE = "esim_pay_currency";
/** How the shopper app says which currency it pays in. */
export const PAY_CURRENCY_HEADER = "x-esim-pay-currency";
