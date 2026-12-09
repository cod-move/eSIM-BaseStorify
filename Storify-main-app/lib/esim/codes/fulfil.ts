import "server-only";

import { mongoose } from "@/lib/db";
import { ORDER_STATUS, PAYMENT_STATUS } from "@/config/app.config";
import { Order, User, Vendor } from "@/models";
import { EsimCode, EsimCodeOrder, EsimCodeProduct, type IEsimCodeOrder } from "@/models/esim-code.model";
import { codesLeft, poolsForLines } from "@/lib/esim/codes/stock";
import { createNotification, notifyAdminsPaymentAnomaly } from "@/lib/notifications/notifications";
import { NotificationType } from "@/models/notification.model";
import { sendEmail } from "@/lib/email/email";

/**
 * A paid card-code line gets one code per unit. Payment settlement queues the
 * jobs (`enqueueOrderCodes`, with the order's eSIMs, patch P3);
 * `processCodeJobs` hands each a code in one atomic write that names the job,
 * so a re-run finds the code it already took instead of taking another, and
 * one code can never go to two orders.
 *
 * No code left (two shoppers paid for the last one): the job waits
 * (`waitingStock`), the admins are told, and the fulfilment cron hands it a
 * code as soon as more are imported — or an admin gives up on it and the
 * order's settlement refunds it like a failed eSIM.
 *
 * A sub-merchant's pool (`vendor`, set up on its own Card codes page) is
 * the merchant's to restock: its low-stock and sold-out notices go to the
 * merchant (in-app, push and email); the admins still hear when a paid
 * order is waiting, since the shopper is owed either a code or a refund.
 */

type Line = { productId?: unknown; variantId?: unknown; quantity?: number; price?: number; name?: string; variantLabel?: string };

/** One job per unit of each code line of a paid order. Idempotent through the unique (order, line, unit) index. */
export async function enqueueOrderCodes(orderId: unknown): Promise<number> {
  if (!mongoose.isValidObjectId(orderId)) return 0;
  const order = await Order.findById(orderId)
    .select({ orderNumber: 1, paymentStatus: 1, status: 1, items: 1, customerId: 1, guestEmail: 1 })
    .lean<{ _id: mongoose.Types.ObjectId; orderNumber: string; paymentStatus: string; status: string; items: Line[]; customerId?: unknown; guestEmail?: string | null } | null>();
  if (!order || order.paymentStatus !== PAYMENT_STATUS.PAID || order.status === ORDER_STATUS.CANCELLED) return 0;
  // Inactive pools too: a line bought while its pool was on sale still gets its code.
  const pools = await poolsForLines(order.items, { activeOnly: false });
  if (!pools.size) return 0;
  const customer = !order.guestEmail && mongoose.isValidObjectId(order.customerId) ? new mongoose.Types.ObjectId(String(order.customerId)) : null;
  const now = new Date();
  let added = 0;
  for (const [lineIndex, item] of order.items.entries()) {
    const pool = pools.get(item);
    if (!pool) continue;
    const name = [item.name, item.variantLabel].filter(Boolean).join(" · ") || pool.name;
    const units = Math.max(1, Number(item.quantity ?? 1));
    for (let unit = 0; unit < units; unit += 1) {
      const result = await EsimCodeOrder.updateOne(
        { order: order._id, lineIndex, unit },
        {
          $setOnInsert: {
            order: order._id,
            orderNumber: order.orderNumber,
            lineIndex,
            unit,
            pool: pool._id,
            customer,
            name,
            state: "queued",
            history: [{ at: now, event: "queued" }],
          },
        },
        { upsert: true },
      );
      added += result.upsertedCount;
    }
  }
  return added;
}

/** The code taken for this job: the one it already has, else the oldest left in its pool. */
async function takeCode(job: IEsimCodeOrder, now: Date) {
  const mine = await EsimCode.findOne({ job: job._id }).select({ _id: 1 }).lean();
  if (mine) return mine._id;
  try {
    const taken = await EsimCode.findOneAndUpdate(
      { pool: job.pool, status: "available", job: null },
      { $set: { status: "sold", job: job._id, order: job.order, orderNumber: job.orderNumber, customer: job.customer, soldAt: now } },
      { sort: { createdAt: 1 }, returnDocument: "after", projection: { _id: 1 } },
    ).lean();
    return taken?._id ?? null;
  } catch (error) {
    // Another run took one for this job at the same moment (unique job index): that one is it.
    if ((error as { code?: number }).code !== 11000) throw error;
    return (await EsimCode.findOne({ job: job._id }).select({ _id: 1 }).lean())?._id ?? null;
  }
}

/** Tells the merchant selling a pool (its owner's account): in-app, push and email, once per key. */
async function notifyMerchant(vendorId: unknown, notice: { title: string; message: string; key: string }) {
  if (!mongoose.isValidObjectId(vendorId)) return;
  const vendor = await Vendor.findById(vendorId).select({ userId: 1 }).lean<{ userId?: unknown } | null>();
  if (!vendor?.userId) return;
  const user = await User.findById(vendor.userId).select({ email: 1 }).lean<{ _id: unknown; email?: string } | null>();
  if (!user) return;
  await createNotification({
    userId: String(user._id),
    type: NotificationType.SYSTEM,
    title: notice.title,
    message: notice.message,
    link: "/vendor/esim/codes",
    data: { dedupeKey: notice.key },
    dedupe: { type: NotificationType.SYSTEM, "data.dedupeKey": notice.key },
  });
  if (user.email) {
    const escape = (text: string) => text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
    await sendEmail({
      to: user.email,
      subject: notice.title,
      html: `<div style="font-family:Arial,Helvetica,sans-serif;max-width:640px;margin:0 auto;color:#222"><h2>${escape(notice.title)}</h2><p>${escape(notice.message)}</p></div>`,
      category: "transactional",
      dedupeKey: notice.key,
    });
  }
}

async function alertOutOfCodes(poolId: unknown, name: string, orderNumber: string) {
  const day = new Date().toISOString().slice(0, 10);
  const pool = await EsimCodeProduct.findById(poolId).select({ vendor: 1 }).lean();
  await notifyAdminsPaymentAnomaly({
    title: "Card codes sold out: an order is waiting",
    message: pool?.vendor
      ? `${name} (a merchant's product): no code left for order ${orderNumber}. The merchant has been told to import more; or give up on it under eSIM → Card codes to refund the shopper.`
      : `${name}: no code left for order ${orderNumber}. Import more codes under eSIM → Card codes; the order gets its code within a minute. Or give up on it there to refund the shopper.`,
    dedupeKey: `esim-codes-out:${poolId}:${day}`,
    link: "/admin/esim/codes",
  }).catch(console.error);
  if (pool?.vendor) {
    await notifyMerchant(pool.vendor, {
      title: "Card codes sold out: an order is waiting",
      message: `${name}: no code left for order ${orderNumber}. Import more under Products → Card codes and the order gets its code within a minute, or refund the unit there (it comes off what you are paid for the order).`,
      key: `esim-codes-out-merchant:${poolId}:${day}`,
    }).catch(console.error);
  }
}

/** Tells the admins once when a pool falls to its low-stock mark; a later import above it re-arms the alert. */
export async function checkLowStock(poolIds: mongoose.Types.ObjectId[]) {
  if (!poolIds.length) return;
  const pools = await EsimCodeProduct.find({ _id: { $in: poolIds }, lowStockAt: { $gt: 0 } }).lean();
  if (!pools.length) return;
  const left = await codesLeft(pools.map((pool) => pool._id as mongoose.Types.ObjectId));
  for (const pool of pools) {
    const count = left.get(String(pool._id)) ?? 0;
    if (count > pool.lowStockAt) {
      if (pool.lowStockNotifiedAt) await EsimCodeProduct.updateOne({ _id: pool._id }, { $set: { lowStockNotifiedAt: null } });
      continue;
    }
    const claimed = await EsimCodeProduct.updateOne({ _id: pool._id, lowStockNotifiedAt: null }, { $set: { lowStockNotifiedAt: new Date() } });
    if (!claimed.modifiedCount) continue;
    if (pool.vendor) {
      // The merchant's own stock: the merchant restocks it.
      await notifyMerchant(pool.vendor, {
        title: "Card codes running low",
        message: `${pool.name}: ${count} code(s) left. Import more under Products → Card codes.`,
        key: `esim-codes-low-merchant:${pool._id}:${pool.updatedAt?.getTime?.() ?? ""}`,
      }).catch(console.error);
      continue;
    }
    await notifyAdminsPaymentAnomaly({
      title: "Card codes running low",
      message: `${pool.name}: ${count} code(s) left. Import more under eSIM → Card codes.`,
      dedupeKey: `esim-codes-low:${pool._id}:${pool.updatedAt?.getTime?.() ?? ""}`,
      link: "/admin/esim/codes",
    }).catch(console.error);
  }
}

async function processOne(job: IEsimCodeOrder): Promise<"fulfilled" | "waiting" | "failed"> {
  const now = new Date();
  if (!job.pool) {
    const message = "The line's product is not sold as card codes";
    await EsimCodeOrder.updateOne(
      { _id: job._id, state: "queued" },
      { $set: { state: "failed", waitingStock: false, lastError: { code: "invalid", message, at: now } }, $push: { history: { at: now, event: "failed", detail: message } } },
    );
    return "failed";
  }
  const code = await takeCode(job, now);
  if (!code) {
    if (!job.waitingStock) {
      const message = "No card code left";
      const moved = await EsimCodeOrder.updateOne(
        { _id: job._id, state: "queued", waitingStock: false },
        { $set: { waitingStock: true, lastError: { code: "sold_out", message, at: now } }, $push: { history: { at: now, event: "waiting", detail: message } } },
      );
      if (moved.modifiedCount) await alertOutOfCodes(job.pool, job.name, job.orderNumber);
    }
    return "waiting";
  }
  const done = await EsimCodeOrder.updateOne(
    { _id: job._id, state: "queued" },
    {
      $set: { state: "fulfilled", waitingStock: false, code, fulfilledAt: now, lastError: null },
      $push: { history: { at: now, event: "fulfilled" } },
    },
  );
  if (!done.matchedCount) {
    // Given up or stopped meanwhile: the code goes back on sale.
    await EsimCode.updateOne(
      { _id: code, job: job._id, status: "sold" },
      { $set: { status: "available", job: null, order: null, orderNumber: "", customer: null, soldAt: null } },
    );
    return "failed";
  }
  return "fulfilled";
}

/** Hands out codes to queued jobs, for one order (settlement) or any (the cron, waiting ones included). */
export async function processCodeJobs(options: { orderId?: string; limit?: number } = {}) {
  const filter: Record<string, unknown> = { state: "queued" };
  if (options.orderId) {
    if (!mongoose.isValidObjectId(options.orderId)) return { fulfilled: 0, waiting: 0, failed: 0, orders: [] as string[] };
    filter.order = new mongoose.Types.ObjectId(options.orderId);
  }
  const jobs = await EsimCodeOrder.find(filter).sort({ createdAt: 1 }).limit(options.limit ?? 200);
  // Waiting jobs of a pool still empty are skipped without a write.
  const left = await codesLeft([...new Set(jobs.filter((job) => job.waitingStock && job.pool).map((job) => String(job.pool)))].map((id) => new mongoose.Types.ObjectId(id)));
  const result = { fulfilled: 0, waiting: 0, failed: 0, orders: new Set<string>() };
  const touched = new Set<string>();
  for (const job of jobs) {
    if (job.waitingStock && job.pool && !(left.get(String(job.pool)) ?? 0)) {
      result.waiting += 1;
      continue;
    }
    const state = await processOne(job);
    result[state] += 1;
    if (state !== "waiting") result.orders.add(String(job.order));
    if (job.pool) touched.add(String(job.pool));
    if (state === "fulfilled" && job.waitingStock && job.pool) left.set(String(job.pool), Math.max(0, (left.get(String(job.pool)) ?? 1) - 1));
  }
  await checkLowStock([...touched].map((id) => new mongoose.Types.ObjectId(id))).catch(console.error);
  return { fulfilled: result.fulfilled, waiting: result.waiting, failed: result.failed, orders: [...result.orders] };
}

/** Paid orders of the last two days with code lines never queued (settlement's work lost): queue them. */
export async function sweepUnqueuedCodeOrders(since: Date): Promise<number> {
  const products = await EsimCodeProduct.distinct("product");
  if (!products.length) return 0;
  const orders = await Order.find({ paymentStatus: PAYMENT_STATUS.PAID, updatedAt: { $gte: since }, "items.productId": { $in: products } })
    .select({ _id: 1 })
    .lean<Array<{ _id: mongoose.Types.ObjectId }>>();
  if (!orders.length) return 0;
  const queued = new Set((await EsimCodeOrder.distinct("order", { order: { $in: orders.map((order) => order._id) } })).map(String));
  let added = 0;
  for (const order of orders) if (!queued.has(String(order._id))) added += await enqueueOrderCodes(order._id);
  return added;
}

/**
 * An admin gives up on a waiting unit (no codes coming): it fails, and the
 * order's settlement refunds it like a failed eSIM.
 */
export async function giveUpCodeJob(jobId: string): Promise<{ order: string; orderNumber: string } | null> {
  if (!mongoose.isValidObjectId(jobId)) return null;
  const now = new Date();
  const message = "Given up by an admin: no code to hand out";
  const job = await EsimCodeOrder.findOneAndUpdate(
    { _id: jobId, state: "queued" },
    { $set: { state: "failed", waitingStock: false, lastError: { code: "given_up", message, at: now } }, $push: { history: { at: now, event: "failed", detail: message } } },
    { returnDocument: "after" },
  ).lean();
  return job ? { order: String(job.order), orderNumber: job.orderNumber } : null;
}
