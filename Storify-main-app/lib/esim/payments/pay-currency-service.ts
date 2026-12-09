import "server-only";

import * as z from "zod";
import { connectDB } from "@/lib/db";
import { getEsimSettings } from "@/models/esim-pricing.model";
import { currentRates } from "@/lib/esim/pricing/fx-service";
import { paymentMethodDefinition } from "./registry";
import { offeredMethods } from "./service";
import { BASE_CURRENCY, PAY_CURRENCY_CHOICES, PAY_CURRENCY_COOKIE, PAY_CURRENCY_HEADER, perUsdOf, type PayCurrencyOffer, type PayCurrencySettings } from "./pay-currency";

/**
 * Paying in another currency: the admin's settings (Admin → eSIM → Pricing),
 * what checkout offers, and the currency a request asks for. The arithmetic
 * is in pay-currency.ts.
 */

const Code = z.enum(PAY_CURRENCY_CHOICES);

export const PayCurrencySettingsSchema = z.object({
  enabled: z.array(Code).max(PAY_CURRENCY_CHOICES.length),
  defaultCurrency: Code,
  markupPercent: z.number().min(0).max(20),
});

export async function getPayCurrencySettings(): Promise<PayCurrencySettings> {
  await connectDB();
  const stored = (await getEsimSettings()).payCurrency;
  return {
    enabled: (stored?.enabled ?? []).filter((code) => code !== BASE_CURRENCY),
    defaultCurrency: stored?.defaultCurrency || BASE_CURRENCY,
    markupPercent: stored?.markupPercent ?? 2,
  };
}

export async function savePayCurrencySettings(next: z.infer<typeof PayCurrencySettingsSchema>) {
  const before = await getPayCurrencySettings();
  const enabled = [...new Set(next.enabled.filter((code) => code !== BASE_CURRENCY))];
  // A default that is not offered would select nothing: USD then.
  const defaultCurrency = next.defaultCurrency === BASE_CURRENCY || enabled.includes(next.defaultCurrency) ? next.defaultCurrency : BASE_CURRENCY;
  const after: PayCurrencySettings = { enabled, defaultCurrency, markupPercent: next.markupPercent };
  const settings = await getEsimSettings();
  settings.payCurrency = { ...after };
  await settings.save();
  return { before, after };
}

/**
 * What a shopper can pay in now: each switched-on currency with a rate and at
 * least one method on offer that takes it. Crypto gateways are left out: they
 * turn the amount into a coin priced in dollars, and a second conversion would
 * only cost the shopper. Never throws: without it, everything is paid in USD.
 */
export async function payCurrencyOffer(): Promise<PayCurrencyOffer | null> {
  try {
    const settings = await getPayCurrencySettings();
    if (!settings.enabled.length) return null;
    const [methods, rates] = await Promise.all([offeredMethods(BASE_CURRENCY), currentRates(settings.enabled)]);
    const currencies = settings.enabled.flatMap((code) => {
      const rate = rates.get(code);
      if (!rate || !(rate.usdPerUnit > 0)) return [];
      const takers = methods
        .filter((method) => {
          const plugin = paymentMethodDefinition(method.code)?.plugin;
          return plugin && !plugin.crypto && plugin.currencies.includes(code);
        })
        .map((method) => method.code);
      return takers.length ? [{ code, perUsd: perUsdOf(rate.usdPerUnit, settings.markupPercent), methods: takers }] : [];
    });
    if (!currencies.length) return null;
    const defaultCurrency = currencies.some((option) => option.code === settings.defaultCurrency) ? settings.defaultCurrency : BASE_CURRENCY;
    return { defaultCurrency, currencies };
  } catch (error) {
    console.error("Reading the payment currencies failed:", error);
    return null;
  }
}

/**
 * The currency the request asks to pay in: the shopper app's header, else the
 * web checkout's cookie. Null outside a request, or when neither is sent.
 */
export async function requestedPayCurrency(): Promise<{ code: string; from: "app" | "web" } | null> {
  try {
    const { cookies, headers } = await import("next/headers");
    const header = (await headers()).get(PAY_CURRENCY_HEADER);
    if (header) return { code: header.trim().toUpperCase().slice(0, 3), from: "app" };
    const cookie = (await cookies()).get(PAY_CURRENCY_COOKIE)?.value;
    return cookie ? { code: cookie.trim().toUpperCase().slice(0, 3), from: "web" } : null;
  } catch {
    return null;
  }
}

export interface PayCurrencyAdminRow {
  code: string;
  /** One US dollar in it, markup included; null without a rate. */
  perUsd: number | null;
  /** The methods on offer that take it (names). */
  methods: string[];
}

/** For the admin card: every currency that can be offered, its rate now and the methods that take it. */
export async function payCurrencyAdmin(): Promise<{ settings: PayCurrencySettings; rows: PayCurrencyAdminRow[] }> {
  const settings = await getPayCurrencySettings();
  const choices = PAY_CURRENCY_CHOICES.filter((code) => code !== BASE_CURRENCY);
  const [methods, rates] = await Promise.all([offeredMethods(BASE_CURRENCY), currentRates([...choices])]);
  const rows = choices.map((code) => {
    const rate = rates.get(code);
    return {
      code,
      perUsd: rate && rate.usdPerUnit > 0 ? perUsdOf(rate.usdPerUnit, settings.markupPercent) : null,
      methods: methods
        .filter((method) => {
          const plugin = paymentMethodDefinition(method.code)?.plugin;
          return plugin && !plugin.crypto && plugin.currencies.includes(code);
        })
        .map((method) => method.name),
    };
  });
  return { settings, rows };
}
