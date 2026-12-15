import "server-only";

import { mongoose } from "@/lib/db";
import { ORDER_STATUS, PAYMENT_STATUS } from "@/config/app.config";
import { Order, User } from "@/models";
import { getSettings } from "@/models/settings.model";
import { NotificationType } from "@/models/notification.model";
import { EsimGiftCard, type GiftCardKind, type IEsimGiftCard } from "@/models/esim-gift-card.model";
import type { AuditContext } from "@/lib/audit";
import { issueStoreCredit } from "@/lib/store-credit/store-credit";
import { createNotification, notifyAdminsPaymentAnomaly } from "@/lib/notifications/notifications";
import { sendEmail } from "@/lib/email/email";
import { escapeHtml } from "@/lib/email/escape-html";
import { appBaseUrl } from "@/lib/app-url";
import { createAdminOrder, resolveAdminOrderLines } from "@/lib/orders/create-admin-order";
import { esimStandInAddress } from "@/lib/esim/checkout/address";
import { decryptCredential, encryptCredential, keyedFingerprint } from "@/lib/esim/secrets";
import { walletCreditOfOrder } from "@/lib/esim/wallet/booking";
import { markOrderDelivered } from "@/lib/esim/fulfillment/delivery";
import { refundUnitsToBalance } from "@/lib/esim/fulfillment/refund";
import { unsellableVariants } from "@/lib/esim/cart/plan-check";
import { findNumberProduct } from "@/lib/esim/numbers/product";
import { formatGiftCode, newGiftCode, normalizeGiftCode } from "@/lib/esim/gift-cards/code";
import { findGiftCardProduct } from "@/lib/esim/gift-cards/product";
import { giftCardSettings, giftSnapshotOf, type GiftCardLineSnapshot } from "@/lib/esim/gift-cards/line";
import { giftNumberLine, holdNumberForCard, releaseCardNumber } from "@/lib/esim/gift-cards/numbers";
import { giftPlanOf } from "@/lib/esim/gift-cards/plans";
import { GIFT_BATCH_MAX, GIFT_MESSAGE_MAX, giftExpiry, giftLineLabel, giftStatusAt, type GiftStatus } from "@/lib/esim/gift-cards/rules";

/**
 * Gift cards: made from a shopper's paid order or by an admin, redeemed by
 * any signed-in shopper, cancelled or run out. See the model
 * (models/esim-gift-card.model.ts) for the states.
 *
 * Money:
 * - A shopper's card is paid through the normal checkout (lib/esim/gift-cards/line.ts).
 *   A balance card is booked as owed (like a wallet top-up), so redeeming it
 *   gives a `wallet_topup` lot that posts nothing; a plan or number card is a
 *   sale, and its redemption is an order at no charge issued as usual.
 * - An admin's card is free: a balance card gives a `goodwill` lot (booked as
 *   a promotion), a plan or number card an order at no charge.
 * - A shopper's card cancelled or run out goes back to the buyer's balance:
 *   a balance card as a `wallet_topup` lot of its amount, a plan or number
 *   card as a refund of its order line to balance (lib/esim/fulfillment/refund.ts).
 */

export const GIFT_PAYMENT_METHOD = "esim_gift_card";
/** A claim this old with nothing to show for it is let go (a request that died midway). */
const REDEEM_CLAIM_MS = 10 * 60_000;

const oid = (value: unknown) => new mongoose.Types.ObjectId(String(value));
const isDuplicate = (error: unknown) => (error as { code?: number })?.code === 11000;
const usd = (minor: number) => new Intl.NumberFormat("en", { style: "currency", currency: "USD" }).format(minor / 100);

/** A fresh code with its fingerprint, re-drawn on the rare clash. */
async function freshCode(): Promise<{ plain: string; fingerprint: string }> {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const plain = normalizeGiftCode(newGiftCode())!;
    const fingerprint = keyedFingerprint(`gift:${plain}`);
    if (!(await EsimGiftCard.exists({ fingerprint }))) return { plain, fingerprint };
  }
  throw new Error("Could not make a unique gift card code");
}

const codeFields = (code: { plain: string; fingerprint: string }) => ({
  code: encryptCredential(code.plain),
  fingerprint: code.fingerprint,
  last4: code.plain.slice(-4),
});

function describeCard(card: Pick<IEsimGiftCard, "kind" | "amountMinor" | "plan">): string {
  if (card.kind === "balance") return `${usd(card.amountMinor)} balance`;
  if (card.kind === "number") return "A phone number";
  return card.plan ? `${card.plan.title} · ${card.plan.variantName}` : "An eSIM";
}

// ---------------------------------------------------------------------------
// Shopper cards, from paid orders.

type GiftOrder = {
  _id: mongoose.Types.ObjectId;
  orderNumber: string;
  status: string;
  paymentStatus: string;
  customerId?: unknown;
  guestEmail?: string | null;
  total?: number;
  tax?: number;
  shippingCost?: number;
  customs?: { dutyAmount?: number | null } | null;
  items: Array<{ variantId?: unknown; price?: number; quantity?: number; lineAttributes?: unknown }>;
};

async function giftOrder(
  orderId: unknown,
): Promise<{ order: GiftOrder; lines: Array<{ lineIndex: number; snapshot: GiftCardLineSnapshot; price: number }> } | null> {
  const product = await findGiftCardProduct();
  if (!product || !mongoose.isValidObjectId(String(orderId))) return null;
  const order = await Order.findById(orderId)
    .select({ orderNumber: 1, status: 1, paymentStatus: 1, customerId: 1, guestEmail: 1, total: 1, tax: 1, shippingCost: 1, customs: 1, items: 1 })
    .lean<GiftOrder | null>();
  if (!order || order.paymentStatus !== PAYMENT_STATUS.PAID || order.status === ORDER_STATUS.CANCELLED) return null;
  const lines = order.items.flatMap((item, lineIndex) => {
    if (String(item.variantId ?? "") !== product.variantId) return [];
    const snapshot = giftSnapshotOf(item.lineAttributes);
    return snapshot ? [{ lineIndex, snapshot, price: Number(item.price || 0) }] : [];
  });
  return lines.length ? { order, lines } : null;
}

/** Gift card lines of this paid order with no card yet (payment settlement counts them, patch P3). */
export async function giftCardsDue(orderId: unknown): Promise<number> {
  const found = await giftOrder(orderId);
  if (!found) return 0;
  const made = await EsimGiftCard.countDocuments({ "purchase.order": found.order._id });
  return Math.max(0, found.lines.length - made);
}

/**
 * Makes the cards a paid order bought. Idempotent on (order, line): payment
 * settlement and the cron may both ask. A number card whose number has gone
 * gets another ordinary one; with none in stock the line is refunded to the
 * buyer's balance and the card is recorded as cancelled.
 */
export async function issueOrderGiftCards(orderId: unknown): Promise<number> {
  const found = await giftOrder(orderId);
  if (!found) return 0;
  const { order, lines } = found;
  const customer = !order.guestEmail && mongoose.isValidObjectId(String(order.customerId ?? "")) ? String(order.customerId) : null;
  if (!customer) {
    await notifyAdminsPaymentAnomaly({
      title: "Gift card could not be made",
      message: `Order ${order.orderNumber}: a gift card needs an account and the order has none. Refund it from the order screen.`,
      dedupeKey: `esim-gift-noaccount:${order._id}`,
      link: `/admin/orders/${order._id}`,
    }).catch(console.error);
    return 0;
  }
  const settings = await giftCardSettings();
  let made = 0;
  for (const { lineIndex, snapshot, price } of lines) {
    if (await EsimGiftCard.exists({ "purchase.order": order._id, "purchase.lineIndex": lineIndex })) continue;
    const now = new Date();
    const expiresAt = giftExpiry(now, settings.expiryDays);
    const paidMinor = Math.round(price * 100);
    // A balance card gives what the order took for it (after any coupon), the figure the ledger booked as owed.
    const amountMinor = snapshot.kind === "balance" ? Math.round(walletCreditOfOrder(order) * 100) : paidMinor;
    const card = new EsimGiftCard({
      ...codeFields(await freshCode()),
      kind: snapshot.kind,
      origin: "shopper",
      creator: oid(customer),
      amountMinor,
      plan:
        snapshot.kind === "plan" && snapshot.plan
          ? {
              productId: oid(snapshot.plan.productId),
              variantId: oid(snapshot.plan.variantId),
              title: snapshot.plan.title,
              variantName: snapshot.plan.variantName,
              days: snapshot.plan.days,
            }
          : null,
      number: snapshot.kind === "number" && snapshot.number ? { id: oid(snapshot.number.id), msisdn: snapshot.number.msisdn, line: snapshot.number } : null,
      purchase: { order: order._id, orderNumber: order.orderNumber, lineIndex, paidMinor },
      message: snapshot.message?.slice(0, GIFT_MESSAGE_MAX) ?? null,
      expiresAt,
      history: [{ at: now, event: "created", detail: `Paid by order ${order.orderNumber}` }],
    });
    try {
      await card.save();
    } catch (error) {
      if (isDuplicate(error)) continue;
      throw error;
    }
    if (card.kind === "number" && !(await holdCardNumber(card, customer, order._id))) {
      await closeForNoStock(card, order);
      continue;
    }
    made += 1;
    await tellBuyer(card, customer).catch((error) => console.error("Gift card: telling the buyer failed:", error));
  }
  // Every line has its card (or was refunded): the order is done.
  if ((await EsimGiftCard.countDocuments({ "purchase.order": order._id })) >= lines.length) {
    await markOrderDelivered(order as unknown as Parameters<typeof markOrderDelivered>[0]).catch(console.error);
  }
  return made;
}

/** Holds the card's number, or another random ordinary one (updating the card). */
async function holdCardNumber(card: IEsimGiftCard, holder: string, order: mongoose.Types.ObjectId | null): Promise<boolean> {
  if (
    card.number &&
    (await holdNumberForCard({ numberId: String(card.number.id), cardId: card._id as mongoose.Types.ObjectId, holder, until: card.expiresAt, order }))
  )
    return true;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const other = await giftNumberLine(holder, undefined);
    if (typeof other === "string") return false;
    if (await holdNumberForCard({ numberId: other.line.id, cardId: card._id as mongoose.Types.ObjectId, holder, until: card.expiresAt, order })) {
      await EsimGiftCard.updateOne(
        { _id: card._id },
        {
          $set: { number: { id: oid(other.line.id), msisdn: other.line.msisdn, line: other.line } },
          $push: { history: { at: new Date(), event: "number", detail: "The number first picked had gone; another was held" } },
        },
      );
      card.number = { id: oid(other.line.id), msisdn: other.line.msisdn, line: other.line };
      return true;
    }
  }
  return false;
}

async function closeForNoStock(card: IEsimGiftCard, order: GiftOrder) {
  const refund = await refundCardLine(card, "Gift card not made: no phone numbers in stock");
  await EsimGiftCard.updateOne(
    { _id: card._id },
    {
      $set: { status: "cancelled", closedAt: new Date(), refund },
      $push: { history: { at: new Date(), event: "cancelled", detail: "No phone numbers in stock; the payment went back to the buyer's balance" } },
    },
  );
  await notifyAdminsPaymentAnomaly({
    title: "Number gift card refunded: no numbers in stock",
    message: `Order ${order.orderNumber}: no ordinary number was free for the gift card. ${refund.state === "done" ? `Refunded ${usd(refund.amountMinor)} to the buyer's balance.` : "Refund it by hand."}`,
    dedupeKey: `esim-gift-nostock:${card._id}`,
    link: `/admin/orders/${order._id}`,
  }).catch(console.error);
}

async function tellBuyer(card: IEsimGiftCard, customer: string) {
  const what = describeCard(card);
  await createNotification({
    userId: customer,
    type: NotificationType.SYSTEM,
    title: "Your gift card is ready",
    message: `${what}. Share the code with whoever you like; it works until ${card.expiresAt.toISOString().slice(0, 10)}.`,
    link: "/account/esims/gift-cards",
    data: { giftCard: String(card._id) },
    dedupe: { type: NotificationType.SYSTEM, "data.giftCard": String(card._id) },
  }).catch(console.error);
  const user = await User.findById(customer).select({ email: 1 }).lean<{ email?: string } | null>();
  if (!user?.email) return;
  const code = formatGiftCode(decryptCredential((await EsimGiftCard.findById(card._id).select("+code").lean())!.code));
  const link = `${appBaseUrl()}/account/esims/gift-cards`;
  await sendEmail({
    to: user.email,
    subject: "Your gift card is ready",
    html: `<div style="font-family:Arial,Helvetica,sans-serif;max-width:640px;margin:0 auto;color:#222">
      <h2>Your gift card is ready</h2>
      <p>${escapeHtml(what)}</p>
      <p style="font-size:22px;font-weight:bold;letter-spacing:2px;font-family:monospace">${escapeHtml(code)}</p>
      <p>Give this code to whoever you like. They redeem it under My eSIMs → Gift cards, signed in. It works until ${escapeHtml(card.expiresAt.toISOString().slice(0, 10))}; if nobody redeems it by then, the payment goes back to your balance.</p>
      <p><a href="${escapeHtml(link)}">My gift cards</a></p>
    </div>`,
    category: "esim-gift-card",
    dedupeKey: `esim-gift-ready:${card._id}`,
  });
}

// ---------------------------------------------------------------------------
// Platform cards.

export interface CreateGiftCardsInput {
  kind: GiftCardKind;
  amountMinor?: number;
  variantId?: string;
  days?: number | null;
  count: number;
  expiresAt: Date;
  message?: string | null;
  note?: string | null;
  adminId: string;
}

export class GiftCardError extends Error {}

/** Makes `count` free cards; returns them with their codes (shown to the admin once, and on request after). */
export async function createPlatformGiftCards(input: CreateGiftCardsInput): Promise<Array<{ id: string; code: string }>> {
  const count = Math.round(input.count);
  if (!(count >= 1 && count <= GIFT_BATCH_MAX)) throw new GiftCardError(`Make between 1 and ${GIFT_BATCH_MAX} cards at a time`);
  if (!(input.expiresAt.getTime() > Date.now() + 60 * 60_000)) throw new GiftCardError("Choose an expiry date in the future");
  let base: Pick<IEsimGiftCard, "amountMinor" | "plan"> & { kind: GiftCardKind };
  if (input.kind === "balance") {
    const amount = Math.round(input.amountMinor ?? 0);
    if (!(amount >= 1 && amount <= 10_000_000)) throw new GiftCardError("Enter the amount the card gives");
    base = { kind: "balance", amountMinor: amount, plan: null };
  } else if (input.kind === "plan") {
    const plan = await giftPlanOf(input.variantId ?? "", input.days ?? null);
    if (typeof plan === "string") throw new GiftCardError(plan);
    base = {
      kind: "plan",
      amountMinor: plan.priceMinor,
      plan: { productId: oid(plan.productId), variantId: oid(plan.variantId), title: plan.title, variantName: plan.variantName, days: plan.days },
    };
  } else {
    base = { kind: "number", amountMinor: 0, plan: null };
  }
  const made: Array<{ id: string; code: string }> = [];
  const now = new Date();
  for (let index = 0; index < count; index += 1) {
    const code = await freshCode();
    const card = new EsimGiftCard({
      ...codeFields(code),
      ...base,
      origin: "platform",
      creator: oid(input.adminId),
      message: input.message?.trim().slice(0, GIFT_MESSAGE_MAX) || null,
      note: input.note?.trim().slice(0, 200) || null,
      expiresAt: input.expiresAt,
      history: [{ at: now, event: "created", detail: "Made by an admin" }],
    });
    if (input.kind === "number") {
      const line = await giftNumberLine(input.adminId, undefined);
      if (typeof line === "string") {
        if (!made.length) throw new GiftCardError("No ordinary phone numbers are in stock");
        break;
      }
      card.number = { id: oid(line.line.id), msisdn: line.line.msisdn, line: line.line };
      card.amountMinor = line.priceMinor;
      await card.save();
      if (!(await holdCardNumber(card, input.adminId, null))) {
        await EsimGiftCard.deleteOne({ _id: card._id });
        if (!made.length) throw new GiftCardError("No ordinary phone numbers are in stock");
        break;
      }
    } else {
      await card.save();
    }
    made.push({ id: String(card._id), code: formatGiftCode(code.plain) });
  }
  return made;
}

// ---------------------------------------------------------------------------
// Redeeming.

export type GiftLookup =
  | { ok: true; card: { id: string; kind: GiftCardKind; title: string; amountMinor: number; message: string | null; expiresAt: string } }
  | { ok: false; reason: "not_found" | "used" | "cancelled" | "expired" | "busy" };

async function cardByCode(input: string) {
  const plain = normalizeGiftCode(input);
  if (!plain) return null;
  return EsimGiftCard.findOne({ fingerprint: keyedFingerprint(`gift:${plain}`) });
}

function refusalOf(status: GiftStatus): Extract<GiftLookup, { ok: false }>["reason"] | null {
  if (status === "redeemed") return "used";
  if (status === "cancelled") return "cancelled";
  if (status === "expired") return "expired";
  if (status === "redeeming") return "busy";
  return null;
}

/** What a code gives, before redeeming it. */
export async function checkGiftCode(code: string): Promise<GiftLookup> {
  const card = await cardByCode(code);
  if (!card) return { ok: false, reason: "not_found" };
  const refusal = refusalOf(giftStatusAt(card));
  if (refusal) return { ok: false, reason: refusal };
  return {
    ok: true,
    card: {
      id: String(card._id),
      kind: card.kind,
      title: describeCard(card),
      amountMinor: card.amountMinor,
      message: card.message,
      expiresAt: card.expiresAt.toISOString(),
    },
  };
}

export type RedeemOutcome =
  | { ok: true; kind: GiftCardKind; title: string; amountMinor: number; orderId: string | null; orderNumber: string | null }
  | { ok: false; reason: Extract<GiftLookup, { ok: false }>["reason"] | "unavailable" | "failed"; detail?: string };

/**
 * Redeems a code for a signed-in shopper. The card is claimed first
 * (active → redeeming, in one write), so two people redeeming the same code
 * at once get it once; whatever fails after puts the card back. A plan or
 * number card becomes an order at no charge: the caller queues and runs its
 * fulfilment after the response.
 */
export async function redeemGiftCard(input: { code: string; userId: string; audit: AuditContext }): Promise<RedeemOutcome> {
  const found = await cardByCode(input.code);
  if (!found) return { ok: false, reason: "not_found" };
  const refusal = refusalOf(giftStatusAt(found));
  if (refusal) return { ok: false, reason: refusal };
  const now = new Date();
  const user = oid(input.userId);
  const card = await EsimGiftCard.findOneAndUpdate(
    { _id: found._id, status: "active", expiresAt: { $gt: now } },
    { $set: { status: "redeeming", redeemedBy: user, redeemingAt: now } },
    { returnDocument: "after" },
  );
  if (!card) return { ok: false, reason: "busy" };

  const release = async (detail: string) => {
    await EsimGiftCard.updateOne(
      { _id: card._id, status: "redeeming" },
      { $set: { status: "active", redeemedBy: null, redeemingAt: null }, $push: { history: { at: new Date(), event: "redeem_failed", detail } } },
    );
  };

  try {
    if (card.kind === "balance") {
      const lot = await issueStoreCredit({
        customerId: input.userId,
        currency: "USD",
        amount: card.amountMinor / 100,
        // A bought card's money was booked as owed when it was paid; an admin's is a promotion.
        source: card.origin === "shopper" ? "wallet_topup" : "goodwill",
        note: `Gift card ····${card.last4}`,
        createdBy: "system",
        idempotencyKey: `esim-gift:${card._id}`,
      });
      if (card.origin !== "shopper") {
        const { postStoreCreditEventSafely } = await import("@/lib/finance/post-events");
        postStoreCreditEventSafely(lot);
      }
      await finishRedeem(card, null);
      await createNotification({
        userId: input.userId,
        type: NotificationType.STORE_CREDIT,
        title: "Gift card redeemed",
        message: `${usd(card.amountMinor)} was added to your balance.`,
        link: "/account/esims/balance",
        data: { lotId: String(lot._id) },
        dedupe: { type: NotificationType.STORE_CREDIT, "data.lotId": String(lot._id) },
      }).catch(console.error);
      return { ok: true, kind: card.kind, title: describeCard(card), amountMinor: card.amountMinor, orderId: null, orderNumber: null };
    }

    const line = await redemptionLine(card);
    if (typeof line === "string") {
      await release(line);
      return { ok: false, reason: "unavailable", detail: line };
    }
    const shopper = await User.findById(user).select({ name: 1, email: 1, phone: 1 }).lean<{ name?: string; email?: string; phone?: string } | null>();
    const address = esimStandInAddress({ name: shopper?.name, email: shopper?.email, phone: shopper?.phone });
    const lines = await resolveAdminOrderLines([line]);
    const order = await createAdminOrder({
      settings: await getSettings(),
      lines,
      customerId: input.userId,
      shippingAddress: { ...address },
      shippingCost: 0,
      discount: 0,
      taxRate: 0,
      paymentMethod: GIFT_PAYMENT_METHOD,
      paymentStatus: "paid",
      notes: `Gift card ····${card.last4}`,
      actorId: input.userId,
      audit: input.audit,
      extra: { esimGiftCard: card._id },
    });
    await finishRedeem(card, { id: order._id as mongoose.Types.ObjectId, orderNumber: order.orderNumber });
    return { ok: true, kind: card.kind, title: describeCard(card), amountMinor: card.amountMinor, orderId: String(order._id), orderNumber: order.orderNumber };
  } catch (error) {
    console.error("Gift card: redeeming failed:", error);
    await release(error instanceof Error ? error.message : String(error)).catch(console.error);
    return { ok: false, reason: "failed" };
  }
}

/** The order line a plan or number card is given as, at no charge; or why it cannot be now. */
async function redemptionLine(
  card: IEsimGiftCard,
): Promise<{ productId: string; variantId: string; quantity: number; price: number; lineAttributes?: Record<string, unknown> } | string> {
  if (card.kind === "plan") {
    if (!card.plan) return "The gift card names no plan";
    const variantId = String(card.plan.variantId);
    if ((await unsellableVariants([variantId])).size) return "This plan is no longer available. Please contact us.";
    return {
      productId: String(card.plan.productId),
      variantId,
      quantity: 1,
      price: 0,
      ...(card.plan.days ? { lineAttributes: { days: card.plan.days } } : {}),
    };
  }
  const product = await findNumberProduct();
  if (!product || !card.number) return "Phone numbers are not available at the moment. Please contact us.";
  const label = giftLineLabel({ kind: "number" });
  return {
    productId: product.productId,
    variantId: product.variantId,
    quantity: 1,
    price: 0,
    lineAttributes: { number: { ...card.number.line, giftCard: String(card._id) }, label: `${label} · +${card.number.msisdn}` },
  };
}

async function finishRedeem(card: IEsimGiftCard, order: { id: mongoose.Types.ObjectId; orderNumber: string } | null) {
  const now = new Date();
  await EsimGiftCard.updateOne(
    { _id: card._id, status: "redeeming" },
    {
      $set: { status: "redeemed", redeemedAt: now, redeemingAt: null, ...(order ? { redeemOrder: order } : {}) },
      $push: { history: { at: now, event: "redeemed", detail: order ? `Order ${order.orderNumber}` : "Added to the balance" } },
    },
  );
  if (card.origin === "shopper") {
    await createNotification({
      userId: String(card.creator),
      type: NotificationType.SYSTEM,
      title: "Your gift card was redeemed",
      message: `The gift card ····${card.last4} (${describeCard(card)}) has been redeemed.`,
      link: "/account/esims/gift-cards",
      data: { giftCardRedeemed: String(card._id) },
      dedupe: { type: NotificationType.SYSTEM, "data.giftCardRedeemed": String(card._id) },
    }).catch(console.error);
  }
}

// ---------------------------------------------------------------------------
// Cancelling and running out.

type Refund = NonNullable<IEsimGiftCard["refund"]>;

/** A bought card's money back to its buyer's balance; nothing for an admin's card. */
async function refundCardLine(card: IEsimGiftCard, reason: string): Promise<Refund> {
  const at = new Date();
  if (card.origin !== "shopper" || !card.purchase) return { state: "none", amountMinor: 0, note: null, at };
  if (card.kind === "balance") {
    await issueStoreCredit({
      customerId: String(card.creator),
      currency: "USD",
      amount: card.amountMinor / 100,
      source: "wallet_topup",
      note: `${reason} (gift card ····${card.last4})`,
      createdBy: "system",
      idempotencyKey: `esim-gift-back:${card._id}`,
    });
    return { state: "done", amountMinor: card.amountMinor, note: null, at };
  }
  const result = await refundUnitsToBalance({
    orderId: String(card.purchase.order),
    lineIndexes: [card.purchase.lineIndex],
    feeMinor: 0,
    reason,
    note: `${reason} (gift card ····${card.last4})`,
    metadata: { giftCard: String(card._id) },
  });
  const amountMinor = Math.round(result.amount * 100);
  if (result.state === "refunded") return { state: "done", amountMinor, note: null, at };
  if (result.state === "nothing" && result.reason !== "order busy") return { state: "none", amountMinor: 0, note: "Nothing left to refund on the order", at };
  await notifyAdminsPaymentAnomaly({
    title: "Refund a gift card by hand",
    message: `Gift card ····${card.last4}, order ${card.purchase.orderNumber}: ${reason}. The refund to the buyer's balance did not go through (${result.reason ?? result.state}); refund it from the order screen.`,
    dedupeKey: `esim-gift-refund:${card._id}`,
    link: `/admin/orders/${card.purchase.order}`,
  }).catch(console.error);
  return { state: "manual", amountMinor, note: result.reason ?? null, at };
}

/**
 * Cancels an active card: its buyer (their own shopper card) or an admin
 * (any card). A bought card is refunded to the buyer's balance; a number
 * card's number goes back on sale.
 */
export async function cancelGiftCard(input: {
  cardId: string;
  actorId: string;
  asAdmin: boolean;
}): Promise<{ ok: true; refund: Refund } | { ok: false; reason: "not_found" | "not_active" }> {
  if (!mongoose.isValidObjectId(input.cardId)) return { ok: false, reason: "not_found" };
  const now = new Date();
  const mine = input.asAdmin ? {} : { creator: oid(input.actorId), origin: "shopper" as const };
  const card = await EsimGiftCard.findOneAndUpdate(
    { _id: input.cardId, status: "active", expiresAt: { $gt: now }, ...mine },
    { $set: { status: "cancelled", closedAt: now, closedBy: oid(input.actorId) } },
    { returnDocument: "after" },
  );
  if (!card) {
    const exists = await EsimGiftCard.exists({ _id: input.cardId, ...mine });
    return { ok: false, reason: exists ? "not_active" : "not_found" };
  }
  return { ok: true, refund: await closeCard(card, input.asAdmin ? "Gift card cancelled by the store" : "Gift card cancelled", "cancelled") };
}

async function closeCard(card: IEsimGiftCard, reason: string, event: "cancelled" | "expired"): Promise<Refund> {
  if (card.kind === "number") await releaseCardNumber(card._id as mongoose.Types.ObjectId).catch(console.error);
  const refund = await refundCardLine(card, reason).catch((error): Refund => {
    console.error("Gift card: refund failed:", error);
    return { state: "manual", amountMinor: 0, note: error instanceof Error ? error.message : String(error), at: new Date() };
  });
  await EsimGiftCard.updateOne(
    { _id: card._id },
    {
      $set: { refund },
      $push: {
        history: {
          at: new Date(),
          event,
          detail: refund.state === "done" ? `${usd(refund.amountMinor)} back to the buyer's balance` : refund.state === "manual" ? "Refund by hand" : null,
        },
      },
    },
  );
  if (card.origin === "shopper" && refund.state === "done" && refund.amountMinor > 0) {
    await createNotification({
      userId: String(card.creator),
      type: NotificationType.STORE_CREDIT,
      title: event === "expired" ? "Gift card expired: money back" : "Gift card cancelled: money back",
      message: `${usd(refund.amountMinor)} from the gift card ····${card.last4} is back in your balance.`,
      link: "/account/esims/gift-cards",
      data: { giftCardClosed: String(card._id) },
      dedupe: { type: NotificationType.STORE_CREDIT, "data.giftCardClosed": String(card._id) },
    }).catch(console.error);
  }
  return refund;
}

/** The cron: cards past their day run out (refunded like a cancellation), and claims left by a failed request are settled. */
export async function runGiftCardHousekeeping(now = new Date()): Promise<{ expired: number; unstuck: number }> {
  let expired = 0;
  for (let index = 0; index < 100; index += 1) {
    const card = await EsimGiftCard.findOneAndUpdate(
      { status: "active", expiresAt: { $lte: now } },
      { $set: { status: "expired", closedAt: now } },
      { returnDocument: "after" },
    );
    if (!card) break;
    await closeCard(card, "Gift card expired unredeemed", "expired");
    expired += 1;
  }
  let unstuck = 0;
  const stale = await EsimGiftCard.find({ status: "redeeming", redeemingAt: { $lt: new Date(now.getTime() - REDEEM_CLAIM_MS) } }).limit(50);
  for (const card of stale) {
    const { StoreCreditTransaction } = await import("@/models/store-credit.model");
    const done = card.redeemOrder || (card.kind === "balance" && (await StoreCreditTransaction.exists({ idempotencyKey: `esim-gift:${card._id}` })));
    await EsimGiftCard.updateOne(
      { _id: card._id, status: "redeeming" },
      done
        ? { $set: { status: "redeemed", redeemedAt: card.redeemingAt ?? now, redeemingAt: null } }
        : {
            $set: { status: "active", redeemedBy: null, redeemingAt: null },
            $push: { history: { at: now, event: "redeem_failed", detail: "The redemption did not finish" } },
          },
    );
    unstuck += 1;
  }
  return { expired, unstuck };
}

// ---------------------------------------------------------------------------
// Showing.

/** The full code of a card, for its buyer (their own active card) or an admin. Counted. */
export async function revealGiftCode(input: { cardId: string; viewerId: string; asAdmin: boolean }): Promise<string | null> {
  if (!mongoose.isValidObjectId(input.cardId)) return null;
  const filter = input.asAdmin ? { _id: input.cardId } : { _id: input.cardId, creator: oid(input.viewerId), origin: "shopper" as const };
  const card = await EsimGiftCard.findOneAndUpdate(filter, { $inc: { views: 1 } }, { returnDocument: "after" })
    .select("+code")
    .lean();
  if (!card) return null;
  return formatGiftCode(decryptCredential(card.code));
}

export interface GiftCardRow {
  id: string;
  kind: GiftCardKind;
  origin: "platform" | "shopper";
  status: GiftStatus;
  last4: string;
  title: string;
  amountMinor: number;
  message: string | null;
  createdAt: string;
  expiresAt: string;
  redeemedAt: string | null;
  canCancel: boolean;
  refund: { state: string; amountMinor: number } | null;
  /** The order it was bought with, and the one it was redeemed as. */
  purchaseOrder: { id: string; orderNumber: string } | null;
  redeemOrder: { id: string; orderNumber: string } | null;
}

export function giftRow(card: IEsimGiftCard | (Omit<IEsimGiftCard, keyof mongoose.Document> & { _id: unknown })): GiftCardRow {
  const status = giftStatusAt(card);
  return {
    id: String(card._id),
    kind: card.kind,
    origin: card.origin,
    status,
    last4: card.last4,
    title: describeCard(card),
    amountMinor: card.amountMinor,
    message: card.message ?? null,
    createdAt: new Date(card.createdAt).toISOString(),
    expiresAt: new Date(card.expiresAt).toISOString(),
    redeemedAt: card.redeemedAt ? new Date(card.redeemedAt).toISOString() : null,
    canCancel: status === "active",
    refund: card.refund ? { state: card.refund.state, amountMinor: card.refund.amountMinor } : null,
    purchaseOrder: card.purchase ? { id: String(card.purchase.order), orderNumber: card.purchase.orderNumber } : null,
    redeemOrder: card.redeemOrder ? { id: String(card.redeemOrder.id), orderNumber: card.redeemOrder.orderNumber } : null,
  };
}

/** A shopper's cards: the ones they bought, and the ones they redeemed. */
export async function myGiftCards(userId: string): Promise<{ bought: GiftCardRow[]; redeemed: GiftCardRow[] }> {
  const user = oid(userId);
  const [bought, redeemed] = await Promise.all([
    EsimGiftCard.find({ creator: user, origin: "shopper" as const }).sort({ createdAt: -1 }).limit(200).lean(),
    EsimGiftCard.find({ redeemedBy: user, status: "redeemed" }).sort({ redeemedAt: -1 }).limit(200).lean(),
  ]);
  return { bought: bought.map((card) => giftRow(card as never)), redeemed: redeemed.map((card) => giftRow(card as never)) };
}
