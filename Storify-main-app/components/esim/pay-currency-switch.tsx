"use client";

import { useEffect, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { cn } from "@/lib/utils";
import { useFallbackTranslator } from "@/hooks/use-fallback-translator";
import { splitPaymentChoice } from "@/lib/esim/payments/method-names";
import {
  BASE_CURRENCY,
  PAY_CURRENCY_COOKIE,
  convertMinor,
  currenciesFor,
  initialPayCurrency,
  pickPayCurrency,
  type PayCurrencyOffer,
} from "@/lib/esim/payments/pay-currency";

let offerOnce: Promise<PayCurrencyOffer | null> | null = null;
function loadOffer(): Promise<PayCurrencyOffer | null> {
  offerOnce ??= fetch("/api/esim/pay/currencies", { cache: "no-store" })
    .then((response) => (response.ok ? response.json() : null))
    .then((json: { data?: PayCurrencyOffer | null } | null) => json?.data ?? null)
    .catch(() => null);
  return offerOnce;
}

/** The offer of other currencies, loaded once per page. */
export function usePayCurrencyOffer(): PayCurrencyOffer | null {
  const [offer, setOffer] = useState<PayCurrencyOffer | null>(null);
  useEffect(() => {
    let live = true;
    void loadOffer().then((value) => live && setOffer(value));
    return () => {
      live = false;
    };
  }, []);
  return offer;
}

function savedCurrency(): string | null {
  if (typeof document === "undefined") return null;
  const match = document.cookie.match(new RegExp(`(?:^|; )${PAY_CURRENCY_COOKIE}=([A-Za-z]{3})`));
  return match ? match[1].toUpperCase() : null;
}

/** Kept a month; the server reads it when it starts the payment. */
function saveCurrency(code: string) {
  document.cookie = `${PAY_CURRENCY_COOKIE}=${code}; path=/; max-age=${30 * 86_400}; samesite=lax`;
}

/** An amount in a currency, in the page's language. */
export function formatPayAmount(locale: string, minor: number, currency: string) {
  return new Intl.NumberFormat(locale, { style: "currency", currency }).format(minor / 100);
}

/**
 * Which currency to pay in, for the method chosen, and what it comes to.
 * `value` is the currency selected; `onChange` keeps the page's own state.
 */
export function PayCurrencyPicker({
  method,
  amountMinor,
  offer,
  value,
  onChange,
  className,
}: {
  method: string;
  /** In USD cents. */
  amountMinor: number;
  offer: PayCurrencyOffer | null;
  value: string;
  onChange: (code: string) => void;
  className?: string;
}) {
  const t = useFallbackTranslator(useTranslations());
  const locale = useLocale();
  const codes = currenciesFor(method, offer);
  if (codes.length < 2) return null;
  const picked = pickPayCurrency(value, method, offer);
  return (
    <div className={cn("space-y-2 rounded-lg border bg-muted/20 p-3", className)}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-medium">{t("esim.payCurrency.label", "Pay in")}</span>
        {codes.map((code) => (
          <button
            key={code}
            type="button"
            onClick={() => onChange(code)}
            aria-pressed={code === (picked?.code ?? BASE_CURRENCY)}
            className={cn(
              "rounded-md border px-2.5 py-1 text-xs font-medium transition-colors",
              code === (picked?.code ?? BASE_CURRENCY) ? "border-primary bg-primary text-primary-foreground" : "bg-background hover:bg-muted",
            )}
          >
            {code}
          </button>
        ))}
      </div>
      {picked && amountMinor > 0 ? (
        <div className="space-y-0.5 text-sm">
          <p className="font-semibold">
            {t("esim.payCurrency.amount", "You pay {amount}", { amount: formatPayAmount(locale, convertMinor(amountMinor, picked.perUsd), picked.code) })}
          </p>
          <p className="text-xs text-muted-foreground">
            {t("esim.payCurrency.rate", "1 USD = {rate} {code}, conversion fee included. Your order is recorded in USD ({usd}).", {
              rate: picked.perUsd.toFixed(4),
              code: picked.code,
              usd: formatPayAmount(locale, amountMinor, BASE_CURRENCY),
            })}
          </p>
        </div>
      ) : null}
    </div>
  );
}

/**
 * On Storify's checkout (patch P92), under the payment methods: when an eSIM
 * gateway's row is chosen that can take other currencies, the shopper picks
 * one and sees the amount. The pick is kept in a cookie the server reads when
 * it starts the payment, so the gateway is asked for the amount shown.
 */
export function EsimCheckoutPayCurrency({ selectedPayment, amountToPay }: { selectedPayment: string | undefined; amountToPay: number }) {
  const offer = usePayCurrencyOffer();
  const method = selectedPayment ? splitPaymentChoice(selectedPayment).extensionMethod : undefined;
  const [saved, setSaved] = useState<string | null>(null);
  useEffect(() => setSaved(savedCurrency()), []);
  const value = initialPayCurrency(saved, method, offer);

  // What the server will read is what is shown: the pick in effect for this method.
  useEffect(() => {
    if (offer && method) saveCurrency(value);
  }, [offer, method, value]);

  if (!method || !offer) return null;
  return (
    <PayCurrencyPicker
      method={method}
      amountMinor={Math.round(amountToPay * 100)}
      offer={offer}
      value={value}
      onChange={(code) => {
        saveCurrency(code);
        setSaved(code);
      }}
    />
  );
}
