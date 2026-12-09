import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { setRequestLocale } from "next-intl/server";
import { paymentPage } from "@/lib/esim/payments/service";
import { EsimPayPage } from "@/components/esim/pay-page";
import { appPaymentReturnUrl } from "@/lib/checkout/app-payment-return";

interface PageProps {
  params: Promise<{ locale: string; reference: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export const metadata: Metadata = { title: "Payment", robots: { index: false, follow: false } };

/**
 * The eSIM payment page (PAY, patch P15): Storify's checkout sends the
 * shopper here for the "extension" method; they pick a method, pay at the
 * gateway (or scan its QR code), and come back here until the order exists.
 */
export default async function EsimPaymentPage({ params, searchParams }: PageProps) {
  const { locale, reference } = await params;
  // Opened by the shopper app (APP-09): done or given up, back through the store's return bridge.
  const query = await searchParams;
  const inApp = query.app === "1";
  // The method the shopper app's own list chose (APP-09): started at once.
  const autoMethod = inApp && typeof query.method === "string" && /^[a-z0-9-]{1,40}$/.test(query.method) ? query.method : undefined;
  // The currency the app's checkout chose to pay in (USD for dollars).
  const currency = typeof query.currency === "string" && /^[A-Za-z]{3}$/.test(query.currency) ? query.currency.toUpperCase() : undefined;
  const appReturn = inApp
    ? { done: await appPaymentReturnUrl(locale, "extension", "return"), cancel: await appPaymentReturnUrl(locale, "extension", "cancel") }
    : null;
  setRequestLocale(locale);
  const view = await paymentPage(reference);
  if (!view) notFound();
  return (
    <div className="container mx-auto max-w-lg px-4 py-10">
      <EsimPayPage initial={view} appReturn={appReturn} autoMethod={autoMethod} currency={currency} />
    </div>
  );
}
