import {
  EsimGiftCancelResult,
  EsimGiftCards,
  EsimGiftCheck,
  EsimGiftCode,
  EsimGiftCodeRequest,
  EsimGiftEmptyInput,
  EsimGiftPlans,
  EsimGiftPlansQuery,
  EsimGiftRedeemResult,
  type EsimGiftCard,
} from "@/contracts/mobile/shop/v1/esim";
import { MobileApiError } from "@/lib/api-core/errors";
import { defineRoute } from "@/lib/api-core/registry";
import { shopAppAuditContext } from "@/lib/api-core/shop/audit-context";
import { toMoney } from "@/lib/api-core/shop/money";
import { connectDB } from "@/lib/db";
import { esimFulfilOrder, esimQueueOrder } from "@/lib/esim/fulfillment";
import { runAfterResponse } from "@/lib/esim/admin/route";
import { cancelGiftCard, checkGiftCode, redeemGiftCard, revealGiftCode, type GiftCardRow } from "@/lib/esim/gift-cards/service";
import { giftCardsPage, GIFT_REFUSALS } from "@/lib/esim/gift-cards/shopper";
import { giftDestinationPlans, searchGiftPlans } from "@/lib/esim/gift-cards/plans";
import { linePriceMinor } from "@/lib/esim/cart/line-attributes";

/**
 * The shopper app's gift cards: the website's own readers and writers
 * (lib/esim/gift-cards) in the contract's shape. Amounts are USD, the store's
 * settlement currency.
 */

const usd = (minor: number) => toMoney(minor / 100, "USD");
const PRESETS_MINOR = [1000, 2000, 5000, 10_000];

function cardOf(row: GiftCardRow): EsimGiftCard {
  return {
    id: row.id,
    kind: row.kind,
    status: row.status,
    last4: row.last4,
    title: row.title,
    value: usd(row.amountMinor),
    ...(row.message ? { message: row.message } : {}),
    createdAt: row.createdAt,
    expiresAt: row.expiresAt,
    ...(row.redeemedAt ? { redeemedAt: row.redeemedAt } : {}),
    canCancel: row.canCancel,
    ...(row.refund?.state === "done" && row.refund.amountMinor > 0 ? { refund: usd(row.refund.amountMinor) } : {}),
    ...(row.redeemOrder ? { redeemOrder: row.redeemOrder } : {}),
  };
}

const refusal = (reason: keyof typeof GIFT_REFUSALS, message?: string) =>
  new MobileApiError(409, "CONFLICT", message ?? GIFT_REFUSALS[reason], { reason: reason.toUpperCase() });

/** GET /me/esim-gift-cards */
export const myGiftCardsRoute = defineRoute({
  id: "me.esimGiftCards.get",
  method: "GET",
  path: "/me/esim-gift-cards",
  auth: "user",
  cache: { kind: "private" },
  output: EsimGiftCards,
  handler: async ({ session }) => {
    await connectDB();
    const page = await giftCardsPage(session.user.id);
    const { shop } = page;
    return {
      bought: page.bought.map(cardOf),
      redeemed: page.redeemed.map(cardOf),
      shop: {
        enabled: shop.enabled,
        kinds: shop.kinds,
        min: usd(shop.balanceMinMinor),
        max: usd(shop.balanceMaxMinor),
        presets: PRESETS_MINOR.filter((value) => value >= shop.balanceMinMinor && value <= shop.balanceMaxMinor).map(usd),
        expiryDays: shop.expiryDays,
        ...(shop.enabled && shop.product ? { product: shop.product } : {}),
        numbers: { inStock: shop.numbers.inStock, ...(shop.numbers.priceMinor !== null ? { price: usd(shop.numbers.priceMinor) } : {}) },
      },
    };
  },
});

/** POST /me/esim-gift-cards/check */
export const checkGiftCardRoute = defineRoute({
  id: "me.esimGiftCards.check",
  method: "POST",
  path: "/me/esim-gift-cards/check",
  auth: "user",
  cache: { kind: "private" },
  input: EsimGiftCodeRequest,
  output: EsimGiftCheck,
  rateLimit: { bucket: "esim:gift-card:check", preset: "moderate" },
  demo: "allow",
  handler: async ({ input }) => {
    await connectDB();
    const result = await checkGiftCode(input.code);
    if (!result.ok) throw refusal(result.reason);
    return {
      kind: result.card.kind,
      title: result.card.title,
      value: usd(result.card.amountMinor),
      ...(result.card.message ? { message: result.card.message } : {}),
      expiresAt: result.card.expiresAt,
    };
  },
});

/** POST /me/esim-gift-cards/redeem */
export const redeemGiftCardRoute = defineRoute({
  id: "me.esimGiftCards.redeem",
  method: "POST",
  path: "/me/esim-gift-cards/redeem",
  auth: "user",
  cache: { kind: "private" },
  input: EsimGiftCodeRequest,
  output: EsimGiftRedeemResult,
  rateLimit: { bucket: "esim:gift-card:redeem", preset: "moderate" },
  demo: "block-mutations",
  handler: async ({ session, input, client, requestId, locale }) => {
    await connectDB();
    const result = await redeemGiftCard({
      code: input.code,
      userId: session.user.id,
      audit: shopAppAuditContext({ session, client, requestId, locale, method: "POST", path: "/me/esim-gift-cards/redeem" }),
    });
    if (!result.ok) throw refusal(result.reason, result.detail);
    if (result.orderId) {
      const orderId = result.orderId;
      await runAfterResponse(async () => {
        await esimQueueOrder(orderId);
        await esimFulfilOrder(orderId).then(
          () => undefined,
          (error) => console.error("Gift card order fulfilment failed:", error),
        );
      });
    }
    return {
      kind: result.kind,
      title: result.title,
      value: usd(result.amountMinor),
      ...(result.orderId && result.orderNumber ? { orderId: result.orderId, orderNumber: result.orderNumber } : {}),
    };
  },
});

/** POST /me/esim-gift-cards/{id}/reveal */
export const revealGiftCardRoute = defineRoute({
  id: "me.esimGiftCards.reveal",
  method: "POST",
  path: "/me/esim-gift-cards/{id}/reveal",
  auth: "user",
  cache: { kind: "private" },
  input: EsimGiftEmptyInput,
  output: EsimGiftCode,
  rateLimit: { bucket: "esim:gift-card:code", preset: "moderate" },
  demo: "allow",
  handler: async ({ session, params }) => {
    await connectDB();
    const code = await revealGiftCode({ cardId: params.id, viewerId: session.user.id, asAdmin: false });
    if (!code) throw new MobileApiError(404, "NOT_FOUND", "Gift card not found.");
    return { code };
  },
});

/** POST /me/esim-gift-cards/{id}/cancel */
export const cancelGiftCardRoute = defineRoute({
  id: "me.esimGiftCards.cancel",
  method: "POST",
  path: "/me/esim-gift-cards/{id}/cancel",
  auth: "user",
  cache: { kind: "private" },
  input: EsimGiftEmptyInput,
  output: EsimGiftCancelResult,
  rateLimit: { bucket: "esim:gift-card:cancel", preset: "moderate" },
  demo: "block-mutations",
  handler: async ({ session, params }) => {
    await connectDB();
    const result = await cancelGiftCard({ cardId: params.id, actorId: session.user.id, asAdmin: false });
    if (!result.ok) {
      if (result.reason === "not_found") throw new MobileApiError(404, "NOT_FOUND", "Gift card not found.");
      throw new MobileApiError(409, "CONFLICT", "This gift card can no longer be cancelled: it was redeemed, cancelled or has expired.", {
        reason: "NOT_ACTIVE",
      });
    }
    return result.refund.state === "done" && result.refund.amountMinor > 0 ? { refund: usd(result.refund.amountMinor) } : {};
  },
});

/** GET /me/esim-gift-cards/plans?slug= (one destination's plans) or ?q= (search, older app versions) */
export const giftCardPlansRoute = defineRoute({
  id: "me.esimGiftCards.plans",
  method: "GET",
  path: "/me/esim-gift-cards/plans",
  auth: "user",
  cache: { kind: "private" },
  input: EsimGiftPlansQuery,
  output: EsimGiftPlans,
  handler: async ({ input, locale }) => {
    await connectDB();
    const one = input.slug ? await giftDestinationPlans(input.slug, locale) : null;
    const products = input.slug ? (one ? [one] : []) : await searchGiftPlans(input.q ?? "", { locale });
    return {
      products: products.map((product) => ({
        productId: product.productId,
        title: product.title,
        variants: product.variants.map((variant) => ({
          variantId: variant.variantId,
          name: variant.name,
          price: usd(variant.perDay ? linePriceMinor(variant.perDay, variant.perDay.defaultDays) : variant.priceMinor),
          ...(variant.perDay
            ? {
                perDay: {
                  minDays: variant.perDay.minDays,
                  maxDays: variant.perDay.maxDays,
                  defaultDays: variant.perDay.defaultDays,
                  pricePerDay: usd(variant.perDay.priceMinor),
                },
              }
            : {}),
        })),
      })),
    };
  },
});

export const esimGiftCardRoutes = [myGiftCardsRoute, checkGiftCardRoute, redeemGiftCardRoute, revealGiftCardRoute, cancelGiftCardRoute, giftCardPlansRoute];
