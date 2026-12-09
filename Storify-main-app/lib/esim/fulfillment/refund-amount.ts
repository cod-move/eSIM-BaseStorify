/**
 * What a shopper paid for some units of an order, for refunding eSIMs that
 * could not be issued (ORD-09). Pure.
 *
 * A unit's share of the order total is its line price over the sum of line
 * prices, so order-level discounts, tax and any delivery charge are spread in
 * proportion — what the shopper actually paid, not the list price. Cents are
 * rounded down per unit, and the total is held to what is still refundable.
 */

export interface RefundInput {
  total: number;
  items: Array<{ price: number; quantity: number }>;
  /** Line index of each unit to refund (one entry per unit). */
  units: number[];
  /** Collected and not yet refunded on the order. */
  refundable: number;
  /**
   * Parts of a line, in cents of its price (a number's first recharge or
   * package, NUM-05): spread like a unit, never "everything left".
   */
  parts?: number[];
}

export function refundAmount(input: RefundInput): number {
  const lineSum = input.items.reduce((sum, item) => sum + item.price * item.quantity, 0);
  if (!(lineSum > 0) || !(input.total > 0) || !(input.refundable > 0)) return 0;
  const ratio = input.total / lineSum;
  const cents = input.units.reduce((sum, lineIndex) => {
    const price = input.items[lineIndex]?.price ?? 0;
    return sum + Math.floor(price * ratio * 100 + 1e-6);
  }, 0) + (input.parts ?? []).reduce((sum, part) => sum + Math.floor(part * ratio + 1e-6), 0);
  // Everything left on the order failed: refund it to the cent, rounding included.
  const everyUnit = !input.parts?.length && input.units.length === input.items.reduce((sum, item) => sum + item.quantity, 0);
  const amount = everyUnit ? input.refundable : cents / 100;
  return Math.round(Math.min(amount, input.refundable) * 100) / 100;
}

/** One seller's slice of a refund (lib/returns/refund-allocation.ts `RefundAllocationShare`). */
export interface UnitRefundShare {
  vendorId: string | null;
  merchandise: number;
  shipping: number;
  tax: number;
  duty: number;
}

/**
 * Which seller each refunded unit belongs to, for an order with lines from
 * more than one seller (a sub-merchant's card codes next to the platform's
 * eSIMs). Without it the refund is spread over every seller in proportion,
 * so a merchant's unrefunded sale would pay for the platform's failed eSIM,
 * and the other way round. The whole amount is goods (`merchandise`), split
 * by each unit's line price; parts of a line weigh their own price. Null for
 * an order with a single seller: the old proportional rule is exact there.
 * `split` is `allocateMoney` (lib/intl/money.ts) (sums exactly to the
 * amount), passed in to keep this file free of imports.
 */
export function unitRefundAllocation(
  input: {
    amount: number;
    items: Array<{ price: number; vendorId?: unknown }>;
    units: number[];
    parts?: Array<{ lineIndex: number; minor: number }>;
  },
  split: (amount: number, weights: number[]) => number[],
): UnitRefundShare[] | null {
  const sellerOf = (lineIndex: number) => {
    const vendor = input.items[lineIndex]?.vendorId;
    return vendor ? String(vendor) : "";
  };
  if (new Set(input.items.map((_, index) => sellerOf(index))).size < 2 || !(input.amount > 0)) return null;
  const weight = new Map<string, number>();
  const add = (seller: string, value: number) => weight.set(seller, (weight.get(seller) ?? 0) + Math.max(0, value));
  for (const lineIndex of input.units) add(sellerOf(lineIndex), Number(input.items[lineIndex]?.price ?? 0));
  for (const part of input.parts ?? []) add(sellerOf(part.lineIndex), part.minor / 100);
  const sellers = [...weight.keys()];
  if (!sellers.length || sellers.every((seller) => !(weight.get(seller)! > 0))) return null;
  const amounts = split(input.amount, sellers.map((seller) => weight.get(seller)!));
  return sellers.map((seller, index) => ({ vendorId: seller || null, merchandise: amounts[index] ?? 0, shipping: 0, tax: 0, duty: 0 }));
}
