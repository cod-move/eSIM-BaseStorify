import * as Crypto from 'expo-crypto';
import { openAuthSessionAsync } from 'expo-web-browser';
import { Linking } from 'react-native';

import { getEsimPayChoices } from '@/api/endpoints/esim-pay';
import { startRedirectPayment, verifyRedirectPayment } from '@/api/endpoints/redirect-payments';
import {
  REDIRECT_PAYMENT_METHODS,
  type PlaceOrderRequest,
  type RedirectPaymentMethod,
  type RedirectVerification,
} from '@/contracts/mobile/shop/v1';
import type { PaymentResult } from '@/features/payments/success-params';

import { checkoutRefOf, payInApp } from './crypto-pay-session';
import { chosenExtension, chosenPayCurrency } from './extension-choice';
import { payBySheet } from './sheet-payment';
import { redirectPending } from './redirect-pending';
import { redirectStarted } from './redirect-return';

/**
 * Paying on a gateway's own page (APP-09, patch P24): the flow the store's
 * API describes for `redirect` methods — PayPal, Pesapal and the others the
 * store switches on, and the eSIM payment page ("extension").
 *
 * 1. POST /checkout/redirect, with one key per tap.
 * 2. The page in the in-app browser, until it comes back on the app link
 *    (or the shopper closes it).
 * 3. POST /checkout/redirect/verify — also when the browser was closed
 *    without coming back: the money may have moved.
 */

export function isRedirectMethod(method: string): method is RedirectPaymentMethod {
  return (REDIRECT_PAYMENT_METHODS as readonly string[]).includes(method);
}

/**
 * One key per tap of the form: a retry of the same request is the same payment.
 * The store takes a UUID only.
 */
let current: { key: string; body: string } | null = null;

function keyFor(body: string): string {
  if (current?.body === body) return current.key;
  const key = Crypto.randomUUID();
  current = { key, body };
  return key;
}

/**
 * The app link's query, as the store's bridge passed it on. A query that
 * cannot be read is left out, not thrown: the verify still runs, as it does
 * for a browser closed without coming back.
 */
export function paramsOf(url: string): Record<string, string> | undefined {
  const start = url.indexOf('?');
  if (start < 0) return {};
  try {
    return Object.fromEntries(new URLSearchParams(url.slice(start + 1).split('#')[0]));
  } catch {
    return undefined;
  }
}

/** The verify's answer as the outcome screen is told; `null` when the shopper gave up. */
export function resultOf(
  verification: RedirectVerification,
  pending: { method: RedirectPaymentMethod; reference: string }
): PaymentResult | null {
  switch (verification.status) {
    case 'PAID':
      return verification.orderNumber
        ? {
            outcome: 'paid',
            orderNumber: verification.orderNumber,
            ...(verification.orderId ? { orderId: verification.orderId } : {}),
          }
        : { outcome: 'redirect-pending', ...pending };
    case 'PENDING':
      return { outcome: 'redirect-pending', ...pending };
    case 'CANCELLED':
      if (verification.refunded) return { outcome: 'failed', reason: 'returned' };
      return verification.reason === 'PAYER_CANCELLED'
        ? null
        : { outcome: 'failed', reason: 'notPaid' };
    case 'FAILED':
      return { outcome: 'failed', reason: 'notPaid' };
  }
}

/** How long a return link may trail the app coming to the front (P58). */
const LINK_GRACE_MS = 800;

/**
 * The page in the browser, until the shopper is back in the app: the URL of
 * the link back, or `null` when they came back another way.
 *
 * On Android the browser counts as closed as soon as the app is in front
 * again, and the link that brought it there can arrive a moment later: it is
 * listened for here too, and waited for that moment (P58).
 */
async function openPage(url: string, returnUrl: string): Promise<string | null> {
  let heard: string | null = null;
  let onHeard: (() => void) | null = null;
  const subscription = Linking.addEventListener('url', (event) => {
    if (!event.url.startsWith(returnUrl)) return;
    heard = event.url;
    onHeard?.();
  });
  try {
    // Android: the page opens in the app's own task. In a task of its own
    // (the default) closing it with Back or × goes through a see-through
    // in-between screen that starts the app again, and the app came back
    // blank; from recents it was fine. In the app's task Back and × simply
    // land on the checkout again.
    const session = await openAuthSessionAsync(url, returnUrl, { createTask: false });
    if (session.type === 'success') return session.url;
    if (heard === null) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, LINK_GRACE_MS);
        onHeard = () => {
          clearTimeout(timer);
          resolve();
        };
      });
    }
    return heard;
  } finally {
    subscription.remove();
  }
}

/** An order the account balance paid (patch P27): placed as cash on delivery is, but paid. */
export function paidFromBalance(result: PaymentResult): PaymentResult {
  return result.outcome === 'placed' ? { ...result, outcome: 'paid' } : result;
}

/** The eSIM payment page, told to start this method at once, in the currency chosen (USD when none). */
function withMethod(url: string, method: string) {
  const currency = chosenPayCurrency() ?? 'USD';
  return `${url}${url.includes('?') ? '&' : '?'}method=${encodeURIComponent(method)}&currency=${currency}`;
}

/** Pays on the gateway's page; `null` when the shopper gave up there. */
export async function payByRedirect(
  locale: string,
  request: PlaceOrderRequest,
  method: RedirectPaymentMethod
): Promise<PaymentResult | null> {
  const body = { ...request, paymentMethod: method };
  const payment = await startRedirectPayment(locale, body, keyFor(JSON.stringify(body)));
  current = null;
  // The eSIM payment page's methods are listed in the app; a crypto one is paid there too.
  let pageUrl = payment.url;
  const checkoutRef = method === 'extension' ? checkoutRefOf(payment.url) : null;
  const pick = chosenExtension();
  // Paid in the app (a crypto address shown, or the sheet taken): the store is asked how it stands.
  // Not finished yet, checkout asks about it again next time.
  const settled = async () => {
    const verification = await verifyRedirectPayment(locale, {
      paymentMethod: method,
      reference: payment.reference,
    });
    const result = resultOf(verification, { method, reference: payment.reference });
    if (result?.outcome === 'redirect-pending') {
      redirectPending.write({ method, reference: payment.reference });
    }
    return result;
  };
  // The gateway's native sheet: paid, closed, failed, or (no sheet on this device) its page.
  const sheet = async (code: string): Promise<PaymentResult | null | undefined> => {
    const shown = await payBySheet(locale, checkoutRef!, code, request);
    if (shown.kind === 'paid') return settled();
    if (shown.kind === 'cancelled') return null;
    if (shown.kind === 'failed') {
      return {
        outcome: 'failed',
        reason: 'sheet',
        message: shown.message.slice(0, 200) || undefined,
      };
    }
    pageUrl = withMethod(payment.url, code);
    return undefined;
  };
  if (checkoutRef && pick?.kind === 'sheet') {
    const result = await sheet(pick.code);
    if (result !== undefined) return result;
  } else if (checkoutRef && pick && !pick.native) {
    // A method paid on its page, chosen in checkout's list: the page starts it at once.
    pageUrl = withMethod(payment.url, pick.code);
  } else if (checkoutRef) {
    const choices = await getEsimPayChoices(locale, checkoutRef).catch(() => null);
    if (choices?.state === 'open' && choices.methods.some((entry) => entry.native)) {
      const end = await payInApp(checkoutRef, pick?.kind === 'crypto' ? pick.code : undefined);
      if (end.kind === 'page') {
        pageUrl = withMethod(payment.url, end.method);
      } else if (end.kind === 'sheet') {
        const result = await sheet(end.method);
        if (result !== undefined) return result;
      } else {
        if (!end.paying) return null;
        return settled();
      }
    }
  }
  // [esim-patch] P58 remembered while the page is open: Android may close the app meanwhile.
  redirectStarted.write({ method, reference: payment.reference });
  let link: string | null;
  try {
    link = await openPage(pageUrl, payment.returnUrl);
  } finally {
    redirectStarted.clear();
  }
  const cameBack = link !== null;
  const returnParams = link !== null ? paramsOf(link) : undefined;
  const verification = await verifyRedirectPayment(locale, {
    paymentMethod: method,
    reference: payment.reference,
    ...(returnParams ? { returnParams } : {}),
  });
  const result = resultOf(verification, { method, reference: payment.reference });
  // Still being confirmed after the shopper came back from the page: asked about again the next
  // time checkout opens. A page closed without coming back is not kept: nothing may have been paid.
  if (result?.outcome === 'redirect-pending' && cameBack) {
    redirectPending.write({ method, reference: payment.reference });
  }
  return result;
}
