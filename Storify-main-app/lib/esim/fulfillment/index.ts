import "server-only";

import type { Types } from "mongoose";
import { PAYMENT_STATUS } from "@/config/app.config";
import { Order } from "@/models";
import { EsimFulfillment } from "@/models/esim-fulfillment.model";
import { EsimProductLink } from "@/models/esim-product-link.model";
import { enqueueOrderFulfillment, processFulfillmentJobs } from "@/lib/esim/fulfillment/service";
import { settleOrderDelivery } from "@/lib/esim/fulfillment/delivery";
import { EsimTopup } from "@/models/esim-topup.model";
import { enqueueOrderTopups, processTopupJobs } from "@/lib/esim/topup/service";
import { findTopupProduct } from "@/lib/esim/topup/product";
import { findWalletProduct } from "@/lib/esim/wallet/product";
import { creditWalletTopups, walletTopupsDue } from "@/lib/esim/wallet/credit";
import { giveCashback, runCashbackSweep } from "@/lib/esim/wallet/cashback";
import { afterResponse } from "@/lib/after-response";
import { EsimNumberOrder } from "@/models/esim-number-order.model";
import { enqueueOrderNumbers, processNumberJobs } from "@/lib/esim/numbers/fulfil";
import { findNumberProduct } from "@/lib/esim/numbers/product";
import { releaseExpiredReservations } from "@/lib/esim/numbers/cart-line";
import { EsimNumberOp } from "@/models/esim-number-op.model";
import { processNumberOps } from "@/lib/esim/numbers/ops";
import { processCardTransfers } from "@/lib/esim/numbers/card-tools";
import { processCardAdjustments } from "@/lib/esim/numbers/admin-adjust";
import { processNumberRequests } from "@/lib/esim/numbers/requests";
import { enqueueOrderNumberTopups } from "@/lib/esim/numbers/topup";
import { findNumberTopupProduct } from "@/lib/esim/numbers/product";
import { restoreAfterTopupOrder } from "@/lib/esim/wallet/park";
import { runTelegramDeletions } from "@/lib/esim/telegram/deletions";
import { EsimCodeOrder } from "@/models/esim-code.model";
import { enqueueOrderCodes, processCodeJobs, sweepUnqueuedCodeOrders } from "@/lib/esim/codes/fulfil";
import { findGiftCardProduct } from "@/lib/esim/gift-cards/product";
import { giftCardsDue, issueOrderGiftCards, runGiftCardHousekeeping } from "@/lib/esim/gift-cards/service";

/**
 * The two ways eSIM fulfilment is driven. Payment settlement calls the first
 * (patch point P3); the `esim-fulfillment` cron calls the second every minute.
 * Both carry an order's top-ups (lib/esim/topup), wallet top-ups
 * (lib/esim/wallet) and number cards (lib/esim/numbers) along with its eSIMs.
 */

/**
 * Queue the paid order's eSIMs and top-ups. Cheap and durable: only writes
 * jobs. A wallet top-up waiting to be credited counts too, so the caller runs
 * `esimFulfilOrder`, which credits it after the response.
 *
 * Any order just paid passes here, so its balance cashback is given from here
 * too, on its own after the response: it has nothing to do with fulfilment,
 * and an order without eSIMs earns it as well. The cron gives one missed.
 */
export async function esimQueueOrder(orderId: string): Promise<number> {
  afterResponse(() => giveCashback(orderId));
  return (await enqueueOrderFulfillment(orderId)) + (await enqueueOrderTopups(orderId)) + (await enqueueOrderNumbers(orderId)) + (await enqueueOrderNumberTopups(orderId)) + (await enqueueOrderCodes(orderId)) + (await walletTopupsDue(orderId)) + (await giftCardsDue(orderId));
}

/** Buy the order's queued eSIMs and make its top-ups now, then deliver if they all settled. */
export async function esimFulfilOrder(orderId: string) {
  const wallet = await creditWalletTopups(orderId);
  const giftCards = await issueOrderGiftCards(orderId).catch((error) => {
    console.error("Gift cards could not be made:", error);
    return 0;
  });
  const numbers = await processNumberJobs({ orderId });
  const codes = await processCodeJobs({ orderId });
  const numberOps = await processNumberOps({ orderId, budgetMs: 10_000 });
  const result = await processFulfillmentJobs({ orderId, budgetMs: 20_000 });
  const topups = await processTopupJobs({ orderId, budgetMs: 10_000 });
  // Always: a top-up can fail as it is queued (its quote gone) and still needs its refund.
  await settleOrderDelivery(orderId);
  // The lines set aside for a top-up go back in the shopper's cart.
  await restoreAfterTopupOrder(orderId).catch(console.error);
  return { ...result, topups, wallet, giftCards, numbers, numberOps, codes };
}

/** How far back the cron looks for paid orders whose jobs were never queued. */
const SWEEP_WINDOW_MS = 2 * 24 * 60 * 60_000;

async function sweepUnqueuedOrders(): Promise<number> {
  const since = new Date(Date.now() - SWEEP_WINDOW_MS);
  // Card codes: their lines are found by product (a product without variants has no variant id).
  const codeLines = await sweepUnqueuedCodeOrders(since).catch((error) => {
    console.error("Card code sweep failed:", error);
    return 0;
  });
  const linked = new Set(
    (await EsimProductLink.find().select({ "variants.variantId": 1 }).lean()).flatMap((link) =>
      link.variants.map((variant) => String(variant.variantId)),
    ),
  );
  const topupProduct = await findTopupProduct();
  if (topupProduct) linked.add(topupProduct.variantId);
  const numberProduct = await findNumberProduct();
  if (numberProduct) linked.add(numberProduct.variantId);
  const numberTopupProduct = await findNumberTopupProduct();
  if (numberTopupProduct) linked.add(numberTopupProduct.variantId);
  const walletProduct = await findWalletProduct();
  const giftProduct = await findGiftCardProduct();
  if (!linked.size && !walletProduct && !giftProduct) return codeLines;
  const orders = await Order.find({ paymentStatus: PAYMENT_STATUS.PAID, updatedAt: { $gte: since } })
    .select({ "items.variantId": 1 })
    .lean<Array<{ _id: Types.ObjectId; items: Array<{ variantId?: unknown }> }>>();
  let added = codeLines;
  // A wallet top-up never credited (settlement's after-response work lost): credit it now. Idempotent.
  if (walletProduct) {
    for (const order of orders.filter((entry) => entry.items.some((item) => String(item.variantId ?? "") === walletProduct.variantId))) {
      added += (await creditWalletTopups(order._id)).credited;
    }
  }
  // A gift card never made (the same): made now. Idempotent.
  if (giftProduct) {
    for (const order of orders.filter((entry) => entry.items.some((item) => String(item.variantId ?? "") === giftProduct.variantId))) {
      added += await issueOrderGiftCards(order._id).catch((error) => {
        console.error("Gift card sweep failed:", error);
        return 0;
      });
    }
  }
  const withEsim = orders.filter((order) => order.items.some((item) => linked.has(String(item.variantId ?? ""))));
  if (!withEsim.length) return added;
  const ids = { order: { $in: withEsim.map((order) => order._id) } };
  const queued = new Set(
    [...(await EsimFulfillment.distinct("order", ids)), ...(await EsimTopup.distinct("order", ids)), ...(await EsimNumberOrder.distinct("order", ids)), ...(await EsimNumberOp.distinct("order", ids))].map(String),
  );
  for (const order of withEsim) {
    if (!queued.has(String(order._id))) {
      added += (await enqueueOrderFulfillment(order._id)) + (await enqueueOrderTopups(order._id)) + (await enqueueOrderNumbers(order._id)) + (await enqueueOrderNumberTopups(order._id));
    }
  }
  return added;
}

/** Orders with a failed eSIM or top-up nobody has refunded yet (a settlement that never ran). */
async function unrefundedOrders(): Promise<string[]> {
  const since = new Date(Date.now() - SWEEP_WINDOW_MS);
  const filter = { state: "failed" as const, refund: null, updatedAt: { $gte: since } };
  return [
    ...new Set(
      [...(await EsimFulfillment.distinct("order", filter)), ...(await EsimTopup.distinct("order", filter)), ...(await EsimNumberOrder.distinct("order", filter)), ...(await EsimNumberOp.distinct("order", filter)), ...(await EsimCodeOrder.distinct("order", filter))].map(String),
    ),
  ];
}

export async function runFulfilmentCron() {
  const swept = await sweepUnqueuedOrders();
  const result = await processFulfillmentJobs({ limit: 100, budgetMs: 35_000 });
  const topups = await processTopupJobs({ limit: 100, budgetMs: 15_000 });
  const numbers = await processNumberJobs({ limit: 100 });
  const numberOps = await processNumberOps({ limit: 100, budgetMs: 15_000 });
  // Card codes, waiting ones included: handed out as soon as codes are imported.
  const codes = await processCodeJobs({ limit: 200 });
  const cardTransfers = await processCardTransfers({ limit: 50, budgetMs: 10_000 });
  // Admin changes to a card's credit whose answer was unclear: resent with the same order id.
  const cardAdjustments = await processCardAdjustments({ limit: 20, budgetMs: 5_000 });
  const numberRequests = await processNumberRequests({ limit: 50, budgetMs: 10_000 });
  // NUM-04: holds nobody paid for go back on sale.
  const released = await releaseExpiredReservations();
  // Gift cards past their day run out (a bought one is refunded to its buyer).
  const giftCards = await runGiftCardHousekeeping().catch((error) => {
    console.error("Gift card housekeeping failed:", error);
    return { expired: 0, unstuck: 0 };
  });
  // The Telegram rewards group: check-ins and the bot's answers whose time is up are deleted.
  const telegramDeleted = await runTelegramDeletions().catch((error) => {
    console.error("Telegram message deletion failed:", error);
    return { deleted: 0, failed: 0 };
  });
  // Balance cashback missed at payment, or still to be taken back after a refund.
  const cashback = await runCashbackSweep().catch((error) => {
    console.error("Balance cashback sweep failed:", error);
    return { given: 0, takenBack: 0 };
  });
  const deliveries: Record<string, string> = {};
  for (const orderId of new Set([...result.orders, ...topups.orders, ...numbers.orders, ...numberOps.orders, ...codes.orders, ...(await unrefundedOrders())])) {
    deliveries[orderId] = await settleOrderDelivery(orderId);
  }
  return { swept, ...result, topups, codes, giftCards, numbers: { ...numbers, released, ops: numberOps, transfers: cardTransfers, adjustments: cardAdjustments, requests: numberRequests }, telegramDeleted, cashback, deliveries };
}
