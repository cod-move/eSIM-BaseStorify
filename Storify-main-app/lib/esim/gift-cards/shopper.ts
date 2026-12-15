import "server-only";

import { findGiftCardProduct } from "@/lib/esim/gift-cards/product";
import { giftCardSettings } from "@/lib/esim/gift-cards/line";
import { ordinaryNumbersInStock, giftNumberLine } from "@/lib/esim/gift-cards/numbers";
import { myGiftCards, type GiftCardRow, type GiftLookup, type RedeemOutcome } from "@/lib/esim/gift-cards/service";
import type { GiftKind } from "@/lib/esim/gift-cards/rules";

/**
 * What the shopper's Gift cards page needs, shared by the website and the
 * app: their cards, what they may buy, and the sentences for a refused code.
 */

export interface GiftCardsPage {
  bought: GiftCardRow[];
  redeemed: GiftCardRow[];
  shop: {
    enabled: boolean;
    kinds: GiftKind[];
    balanceMinMinor: number;
    balanceMaxMinor: number;
    expiryDays: number;
    product: { productId: string; variantId: string } | null;
    /** Ordinary numbers in stock, and what a number card costs now (one random number's price, first credit included). */
    numbers: { inStock: number; priceMinor: number | null };
  };
}

export async function giftCardsPage(userId: string): Promise<GiftCardsPage> {
  const [cards, settings, product, inStock] = await Promise.all([myGiftCards(userId), giftCardSettings(), findGiftCardProduct(), ordinaryNumbersInStock()]);
  const sample = settings.kinds.includes("number") && inStock > 0 ? await giftNumberLine(userId, undefined) : null;
  return {
    ...cards,
    shop: {
      enabled: settings.enabled && Boolean(product),
      kinds: settings.kinds,
      balanceMinMinor: settings.balanceMinMinor,
      balanceMaxMinor: settings.balanceMaxMinor,
      expiryDays: settings.expiryDays,
      product,
      numbers: { inStock, priceMinor: sample && typeof sample !== "string" ? sample.priceMinor : null },
    },
  };
}

export const GIFT_REFUSALS: Record<Extract<GiftLookup, { ok: false }>["reason"] | Extract<RedeemOutcome, { ok: false }>["reason"], string> = {
  not_found: "This code is not a gift card. Check it and try again.",
  used: "This gift card has already been redeemed.",
  cancelled: "This gift card was cancelled.",
  expired: "This gift card has expired.",
  busy: "This gift card is being redeemed right now. Try again in a minute.",
  unavailable: "This gift card cannot be redeemed right now.",
  failed: "The gift card could not be redeemed. Please try again or contact us.",
};
