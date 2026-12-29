import { orderCreditApplied, type OrderStoreCredit } from "@/lib/store-credit/order-credit";
import { walletAttributesOf, walletCreditOfOrder } from "@/lib/esim/wallet/booking";
import { toMinor } from "@/lib/esim/wallet/deduct-policy";

/**
 * Cashback for paying with the balance: what an order earns. Pure, and in
 * whole minor units (cents) and basis points (5% = 500) throughout; Storify
 * keeps order amounts in major units, so they are read as cents first.
 *
 * What counts:
 * - Only the part the balance paid. With the rest paid another way, that rest
 *   earns nothing.
 * - Never money that is still the shopper's to spend: a wallet top-up, or a
 *   balance gift card. (A gift card bought with the balance and redeemed back
 *   into it would otherwise earn cashback round and round.) Both carry
 *   `lineAttributes.wallet`, as for the referral commission.
 * - Everything else in the order, whoever sells it: the offer is on the way of
 *   paying, and checkout shows it for the whole order.
 * - What was refunded no longer counts: the credit given back first (Storify
 *   refunds an order's credit before its card money), and never more than the
 *   order still keeps. A cancelled order earns nothing.
 */

/** 50%: a slip of the keyboard must not give the store away. */
export const MAX_CASHBACK_BP = 5000;

export interface CashbackSettings {
  enabled: boolean;
  /** Hundredths of a percent: 5% is 500. */
  percentBp: number;
}

export const DEFAULT_CASHBACK: CashbackSettings = { enabled: false, percentBp: 500 };

/** The percentage shoppers are offered now (5, 2.5), or null when there is no offer. */
export function offeredPercent(settings: Partial<CashbackSettings> | null | undefined): number | null {
  const bp = Math.floor(Number(settings?.percentBp) || 0);
  return settings?.enabled && bp > 0 ? Math.min(bp, MAX_CASHBACK_BP) / 100 : null;
}

/** "2.5" → 250; null when it is not a percentage from 0.01 to 50 with at most two decimals. */
export function parsePercentBp(text: string): number | null {
  const match = /^(\d{1,3})(?:[.,](\d{1,2}))?$/.exec(text.trim());
  if (!match) return null;
  const bp = Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0"));
  return bp >= 1 && bp <= MAX_CASHBACK_BP ? bp : null;
}

/** a × b ÷ c for whole numbers, rounded down; exact however large the product. */
function mulDiv(a: number, b: number, c: number): number {
  if (!(a > 0) || !(b > 0) || !(c > 0)) return 0;
  return Number((BigInt(a) * BigInt(b)) / BigInt(c));
}

/** The cashback on an amount, rounded down to the cent. */
export function cashbackMinor(amountMinor: number, percentBp: number): number {
  return mulDiv(amountMinor, percentBp, 10_000);
}

export type CashbackOrder = Parameters<typeof walletCreditOfOrder>[0] & {
  status?: string | null;
  refundedTotal?: number | null;
  storeCredit?: OrderStoreCredit | null;
};

/** What the balance paid on this order that still earns cashback, in minor units. */
export function cashbackBaseMinor(order: CashbackOrder, exponent = 2): number {
  if (order.status === "cancelled") return 0;
  const total = toMinor(Number(order.total) || 0, exponent);
  const paid = Math.min(total, toMinor(orderCreditApplied(order), exponent));
  const goods = Math.max(0, total - toMinor(walletCreditOfOrder(order), exponent));
  const earning = mulDiv(paid, goods, total);
  const givenBack = Math.min(paid, toMinor(Math.max(0, Number(order.storeCredit?.refunded) || 0), exponent));
  const kept = goods - toMinor(Math.max(0, Number(order.refundedTotal) || 0), exponent);
  return Math.max(0, Math.min(earning - givenBack, kept));
}

/** What a refund still has to take back, given what was given and what earlier refunds dealt with. */
export function cashbackOwedMinor(
  given: { amountMinor: number; percentBp: number; takenMinor: number; shortMinor: number },
  order: CashbackOrder,
  exponent = 2,
): number {
  const earned = cashbackMinor(cashbackBaseMinor(order, exponent), given.percentBp);
  return Math.max(0, given.amountMinor - earned - given.takenMinor - given.shortMinor);
}

/**
 * Whether a cart paid with the balance would earn anything: false when it is
 * only top-ups and balance gift cards. Another method's payment fee, a line of
 * the cart (patch P29) that the balance does not pay, says nothing either way.
 */
export function cartEarnsCashback(items: ReadonlyArray<{ lineAttributes?: unknown }>): boolean {
  const isFee = (item: { lineAttributes?: unknown }) => Boolean((item.lineAttributes as { paymentFee?: unknown } | null | undefined)?.paymentFee);
  return items.some((item) => !walletAttributesOf(item) && !isFee(item));
}
