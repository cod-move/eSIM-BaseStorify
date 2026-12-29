import { orderCreditApplied, type OrderStoreCredit } from "@/lib/store-credit/order-credit";
import { walletAttributesOf } from "@/lib/esim/wallet/booking";
import { toMinor } from "@/lib/esim/wallet/deduct-policy";

/**
 * Cashback for paying with the balance: what an order earns. Pure, and in
 * whole minor units (cents) and basis points (5% = 500) throughout; Storify
 * keeps order amounts in major units, so they are read as cents first.
 *
 * What counts:
 * - Only the part the balance paid. With the rest paid another way, that rest
 *   earns nothing.
 * - Only the store's own eSIM lines (`lineEarnsCashback`): plans, eSIM top-ups,
 *   phone number eSIMs, and gift cards for either. Never a seller's product or
 *   any other goods, a number top-up, the payment fee, a wallet top-up or a
 *   balance gift card (bought with the balance and redeemed back into it, that
 *   one would earn cashback round and round).
 * - In an order that also has other goods, the eSIMs' share is by the lines'
 *   prices, of the total less shipping and duty. The share is kept with the
 *   cashback, so a plan taken off the shelves later changes nothing.
 * - What was refunded no longer counts: the credit given back first (Storify
 *   refunds an order's credit before its card money), and never more than the
 *   order still keeps. An order records what it refunded, not for which line,
 *   so in a mixed order a refund counts against every line in proportion. A
 *   cancelled order earns nothing.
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

/** The product of `times` over the product of `over`, whole numbers, rounded down; exact however large the products. */
function ratio(times: number[], over: number[]): number {
  if (![...times, ...over].every((value) => value > 0)) return 0;
  const product = (values: number[]) => values.reduce((all, value) => all * BigInt(value), BigInt(1));
  return Number(product(times) / product(over));
}

/** The cashback on an amount, rounded down to the cent. */
export function cashbackMinor(amountMinor: number, percentBp: number): number {
  return ratio([amountMinor, percentBp], [10_000]);
}

type Line = { variantId?: unknown; price?: number | null; quantity?: number | null; lineAttributes?: unknown };

/**
 * Whether a cart or order line is one of the store's own eSIMs. The module's
 * own products are told by the attributes the server settled on the line; a
 * plan by its variant, which is one of the published eSIM variants
 * (`EsimProductLink`; sellers have none).
 */
export function lineEarnsCashback(line: Line, esimVariants: ReadonlySet<string>): boolean {
  if (walletAttributesOf(line)) return false;
  const attributes = (line.lineAttributes && typeof line.lineAttributes === "object" ? line.lineAttributes : {}) as Record<string, unknown>;
  if (attributes.numberTopup || attributes.paymentFee) return false;
  if (attributes.topup || attributes.number || attributes.giftCard) return true;
  return Boolean(line.variantId) && esimVariants.has(String(line.variantId));
}

/** The eSIM lines' part of an order's lines, by price. */
export interface EsimShare {
  esimMinor: number;
  linesMinor: number;
}

export function esimShareOf(items: readonly Line[] | null | undefined, esimVariants: ReadonlySet<string>, exponent = 2): EsimShare {
  const share = { esimMinor: 0, linesMinor: 0 };
  for (const line of items ?? []) {
    const gross = toMinor(Math.max(0, Number(line.price) || 0), exponent) * Math.max(1, Math.floor(Number(line.quantity) || 1));
    share.linesMinor += gross;
    if (lineEarnsCashback(line, esimVariants)) share.esimMinor += gross;
  }
  return share;
}

export type CashbackOrder = {
  status?: string | null;
  total?: number | null;
  shippingCost?: number | null;
  customs?: { dutyAmount?: number | null } | null;
  items?: readonly Line[] | null;
  refundedTotal?: number | null;
  storeCredit?: OrderStoreCredit | null;
};

/** What the balance paid for this order's eSIMs that still earns cashback, in minor units. */
export function cashbackBaseMinor(order: CashbackOrder, share: EsimShare, exponent = 2): number {
  if (order.status === "cancelled") return 0;
  const minor = (value: unknown) => toMinor(Math.max(0, Number(value) || 0), exponent);
  const total = minor(order.total);
  const goods = total - minor(order.shippingCost) - minor(order.customs?.dutyAmount);
  const paid = Math.min(total, toMinor(orderCreditApplied(order), exponent));
  const esimsOf = (amount: number) => ratio([amount, goods, share.esimMinor], [total, share.linesMinor]);
  return Math.min(esimsOf(paid - minor(order.storeCredit?.refunded)), esimsOf(total - minor(order.refundedTotal)));
}

/** What a refund still has to take back, given what was given and what earlier refunds dealt with. */
export function cashbackOwedMinor(
  given: EsimShare & { amountMinor: number; percentBp: number; takenMinor: number; shortMinor: number },
  order: CashbackOrder,
  exponent = 2,
): number {
  const earned = cashbackMinor(cashbackBaseMinor(order, given, exponent), given.percentBp);
  return Math.max(0, given.amountMinor - earned - given.takenMinor - given.shortMinor);
}

/** Whether a cart paid with the balance would earn anything: it has an eSIM line. */
export function cartEarnsCashback(items: readonly Line[], esimVariants: ReadonlySet<string>): boolean {
  return items.some((item) => lineEarnsCashback(item, esimVariants));
}
