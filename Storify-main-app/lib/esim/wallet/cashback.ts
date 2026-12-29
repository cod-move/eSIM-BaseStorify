import "server-only";

import { mongoose } from "@/lib/db";
import { ORDER_STATUS } from "@/config/app.config";
import { Order, User } from "@/models";
import { EsimProductLink } from "@/models/esim-product-link.model";
import { EsimCashback, type IEsimCashback } from "@/models/esim-cashback.model";
import { getEsimSettings } from "@/models/esim-pricing.model";
import { NotificationType } from "@/models/notification.model";
import { StoreCreditAccount, StoreCreditTransaction } from "@/models/store-credit.model";
import { audit } from "@/lib/audit";
import { LEDGER_ACCOUNT, LEDGER_BOOK } from "@/lib/finance/accounts";
import { postLedgerEntries, postingKey } from "@/lib/finance/ledger";
import { financeSession, financeTransaction } from "@/lib/finance/transaction";
import { currencyMinorUnitExponent } from "@/lib/intl/money";
import { createNotification, notifyAdminsPaymentAnomaly } from "@/lib/notifications/notifications";
import { systemActor } from "@/lib/orders/audit-order";
import { SETTLED_PAYMENT_STATUSES } from "@/lib/orders/order-payment-status";
import { isRefundInFlight } from "@/lib/orders/refund-in-flight";
import { cartEarnsCashback, cashbackBaseMinor, cashbackMinor, cashbackOwedMinor, esimShareOf, offeredPercent, type CashbackOrder } from "@/lib/esim/wallet/cashback-rules";
import { planDeduction, toMajor, toMinor } from "@/lib/esim/wallet/deduct-policy";

/**
 * Cashback for paying with the balance (what counts: ./cashback-rules.ts).
 *
 * Given as soon as the order is paid, to the shopper who paid it, as store
 * credit of its own source (`wallet_cashback`, patch P97) that never expires.
 * Once per order: `EsimCashback` is unique on the order and the lot has an
 * idempotency key of its own. The lot, the record, the balance and the audit
 * row are one transaction.
 *
 * Given to nobody else: a guest has no balance; an exchange order's credit is
 * its return's money, not the balance (it has no hold); the till (POS) is not
 * part of the offer.
 *
 * Refunded, cancelled, or an eSIM that could not be issued: the share of what
 * went back is taken off the balance again, at the rate it was given at. Each
 * refund takes only what earlier ones have not (`takenMinor`), so several
 * partial refunds never take it twice. The balance never goes below nothing:
 * what it cannot cover is recorded once (`shortMinor`) and left to the admins,
 * as a referral reward is.
 *
 * Booked like credit the store gives (goodwill): a promotion, reversed when
 * taken back.
 */

const SOURCE = "wallet_cashback" as const;
const giveKey = (orderId: unknown) => `esim-cashback:${orderId}`;
/** `takenMinor` grows with every take-back, so it numbers them. */
const takeKey = (orderId: unknown, takenBefore: number) => `esim-cashback-back:${orderId}:${takenBefore}`;

/** How far back the cron looks for orders whose cashback, or its take-back, was missed. */
const SWEEP_WINDOW_MS = 2 * 24 * 60 * 60_000;

type OrderView = CashbackOrder & {
  _id: mongoose.Types.ObjectId;
  orderNumber: string;
  paymentStatus?: string;
  channel?: string;
  currency?: string;
  customerId?: unknown;
  guestEmail?: string | null;
  exchangeOf?: { returnId?: unknown } | null;
  refundInFlightAt?: Date | null;
  paidAt?: Date | null;
  createdAt: Date;
};

const ORDER_FIELDS = {
  orderNumber: 1, status: 1, paymentStatus: 1, channel: 1, currency: 1, customerId: 1, guestEmail: 1, exchangeOf: 1, refundInFlightAt: 1, paidAt: 1, createdAt: 1,
  total: 1, tax: 1, shippingCost: 1, customs: 1, items: 1, refundedTotal: 1, storeCredit: 1,
};

const readOrder = (orderId: unknown) =>
  mongoose.isValidObjectId(orderId) ? Order.findById(orderId).select(ORDER_FIELDS).lean<OrderView | null>() : Promise.resolve(null);

const isDuplicate = (error: unknown) => (error as { code?: number })?.code === 11000;

/** The percentage offered now, for the shopper's pages; null hides the offer. */
export async function cashbackPercent(): Promise<number | null> {
  return offeredPercent((await getEsimSettings()).cashback);
}

/** Which of these lines' variants are the store's published eSIM plans. */
async function esimVariantsOf(items: ReadonlyArray<{ variantId?: unknown }>): Promise<Set<string>> {
  const asked = new Set(items.map((item) => String(item.variantId ?? "")).filter((id) => mongoose.isValidObjectId(id)));
  if (!asked.size) return new Set();
  const links = await EsimProductLink.find({ "variants.variantId": { $in: [...asked].map((id) => new mongoose.Types.ObjectId(id)) } })
    .select({ "variants.variantId": 1 })
    .lean<Array<{ variants: Array<{ variantId: unknown }> }>>();
  return new Set(links.flatMap((link) => link.variants.map((variant) => String(variant.variantId))).filter((id) => asked.has(id)));
}

/** Whether paying this cart with the balance would earn anything. */
export async function cartQualifies(items: ReadonlyArray<{ variantId?: unknown; lineAttributes?: unknown }>): Promise<boolean> {
  return cartEarnsCashback(items, await esimVariantsOf(items));
}

/** Whether the balance paid for this order and its shopper can be given cashback. */
function qualifies(order: OrderView | null): order is OrderView {
  return Boolean(
    order &&
      SETTLED_PAYMENT_STATUSES.includes(String(order.paymentStatus)) &&
      order.status !== ORDER_STATUS.CANCELLED &&
      order.channel !== "pos" &&
      !order.guestEmail &&
      mongoose.isValidObjectId(order.customerId) &&
      order.storeCredit?.state === "spent" &&
      order.storeCredit.holdKey &&
      !order.exchangeOf?.returnId,
  );
}

const liveLot = (now: Date) => ({ type: "issue", remaining: { $gt: 0 }, $or: [{ expiresAt: null }, { expiresAt: { $gt: now } }] });
type LiveLot = { _id: mongoose.Types.ObjectId; remaining: number; expiresAt?: Date | null; createdAt: Date };

async function liveLots(customerId: mongoose.Types.ObjectId, currency: string): Promise<LiveLot[]> {
  return StoreCreditTransaction.find({ customerId, currency, ...liveLot(new Date()) })
    .select("_id remaining expiresAt createdAt")
    .session(financeSession() ?? null)
    .lean<LiveLot[]>();
}

/** Gives a paid order its cashback, if it earns any; the amount given now, in minor units. Safe to ask twice. */
export async function giveCashback(orderId: unknown): Promise<number> {
  const settings = (await getEsimSettings()).cashback;
  if (offeredPercent(settings) === null) return 0;
  const order = await readOrder(orderId);
  if (!qualifies(order) || (await EsimCashback.exists({ order: order._id }))) return 0;
  const currency = String(order.currency || "USD").toUpperCase();
  const exponent = currencyMinorUnitExponent(currency);
  const percentBp = settings!.percentBp;
  const items = order.items ?? [];
  const share = esimShareOf(items, await esimVariantsOf(items), exponent);
  const baseMinor = cashbackBaseMinor(order, share, exponent);
  const amountMinor = cashbackMinor(baseMinor, percentBp);
  if (!(amountMinor > 0)) return 0;
  const customerId = new mongoose.Types.ObjectId(String(order.customerId));
  if (!(await User.exists({ _id: customerId }))) return 0;

  const given = await financeTransaction("esim:cashback-give", async () => {
    const session = financeSession();
    if (await EsimCashback.exists({ order: order._id }).session(session ?? null)) return null;
    const account = await StoreCreditAccount.findOneAndUpdate(
      { customerId, currency },
      { $setOnInsert: { balance: 0 } },
      { upsert: true, returnDocument: "after", session },
    ).lean<{ _id: mongoose.Types.ObjectId } | null>();
    if (!account) throw new Error("Store credit account could not be opened");
    const amount = toMajor(amountMinor, exponent);
    const [lot] = await StoreCreditTransaction.create(
      [
        {
          accountId: account._id,
          customerId,
          currency,
          type: "issue",
          amount,
          remaining: amount,
          source: SOURCE,
          orderId: order._id,
          note: `Balance cashback ${percentBp / 100}%, order ${order.orderNumber}`,
          createdBy: "esim-cashback",
          idempotencyKey: giveKey(order._id),
        },
      ],
      { session },
    );
    const [record] = await EsimCashback.create(
      [{ order: order._id, orderNumber: order.orderNumber, customer: customerId, currency, ...share, baseMinor, percentBp, amountMinor, lot: lot!._id }],
      { session },
    );
    const balanceMinor = (await liveLots(customerId, currency)).reduce((sum, entry) => sum + toMinor(entry.remaining, exponent), 0);
    await StoreCreditAccount.updateOne({ _id: account._id }, { $set: { balance: toMajor(balanceMinor, exponent) } }, { session });
    await audit(systemActor(), {
      action: "CREATE",
      resource: "storeCredit",
      resourceId: String(lot!._id),
      resourceName: String(customerId),
      changes: {
        after: { customerId: String(customerId), orderId: String(order._id), baseMinor, percentBp, amountMinor, balanceMinor, currency },
        summary: `Gave ${amount.toFixed(exponent)} ${currency} balance cashback for order ${order.orderNumber}`,
      },
    });
    return record!.toObject() as IEsimCashback;
  }).catch((error) => {
    // Asked twice at once (settlement and the cron): the other one gave it.
    if (isDuplicate(error)) return null;
    throw error;
  });
  if (!given) return 0;

  await bookCashback(given).catch((error) => console.error(`[esim] cashback of order ${order.orderNumber} not booked yet:`, error));
  const formatted = new Intl.NumberFormat("en", { style: "currency", currency }).format(toMajor(amountMinor, exponent));
  await createNotification({
    userId: String(customerId),
    type: NotificationType.STORE_CREDIT,
    title: "Cashback added",
    message: `${formatted} cashback was added to your balance for paying with it.`,
    link: "/account/store-credit",
    data: { lotId: String(given.lot) },
    dedupe: { type: NotificationType.STORE_CREDIT, "data.lotId": String(given.lot) },
  }).catch(console.error);
  return amountMinor;
}

/**
 * Takes back the cashback on what an order has refunded; the amount taken now,
 * in minor units. Safe to ask twice. While a refund is still being recorded
 * nothing is taken: it may be rolled back, and the credit it gives, which
 * usually covers this, may not be there yet; the cron asks again.
 *
 * `settle`: what the balance cannot cover is written off to the admins.
 */
export async function takeBackCashback(orderId: unknown, options: { settle?: boolean } = {}): Promise<number> {
  if (!mongoose.isValidObjectId(orderId)) return 0;
  const id = new mongoose.Types.ObjectId(String(orderId));
  const known = await EsimCashback.findOne({ order: id }).lean<IEsimCashback | null>();
  if (!known) return 0;
  const exponent = currencyMinorUnitExponent(known.currency);
  const order = await readOrder(id);
  if (!order || isRefundInFlight(order) || !(cashbackOwedMinor(known, order, exponent) > 0)) return 0;

  const moved = await financeTransaction("esim:cashback-take-back", async () => {
    const session = financeSession();
    const record = await EsimCashback.findOne({ order: id }).session(session ?? null).lean<IEsimCashback | null>();
    const owed = record ? cashbackOwedMinor(record, order, exponent) : 0;
    if (!record || !(owed > 0)) return null;

    const lots = await liveLots(record.customer, record.currency);
    const balanceMinor = lots.reduce((sum, lot) => sum + toMinor(lot.remaining, exponent), 0);
    // The cashback's own lot first, then as a checkout spends: soonest to expire first.
    const minorOf = (lot: LiveLot) => ({ id: lot._id, remainingMinor: toMinor(lot.remaining, exponent), expiresAt: lot.expiresAt, createdAt: lot.createdAt });
    const isOwn = (lot: LiveLot) => String(lot._id) === String(record.lot);
    const own = planDeduction(lots.filter(isOwn).map(minorOf), owed);
    const rest = planDeduction(lots.filter((lot) => !isOwn(lot)).map(minorOf), own.short);
    const takes = [...own.takes, ...rest.takes];
    const taken = owed - rest.short;
    const short = options.settle ? rest.short : 0;
    if (!(taken > 0) && !(short > 0)) return null;

    const claimed = await EsimCashback.updateOne(
      { _id: record._id, takenMinor: record.takenMinor, shortMinor: record.shortMinor },
      { $inc: { takenMinor: taken, shortMinor: short }, ...(taken > 0 ? { $set: { unbooked: true } } : {}) },
      { session },
    );
    if (claimed.modifiedCount !== 1) throw new Error("The cashback changed meanwhile");

    if (taken > 0) {
      for (const take of takes) {
        const amount = toMajor(take.amountMinor, exponent);
        const result = await StoreCreditTransaction.updateOne(
          { _id: take.id, ...liveLot(new Date()), remaining: { $gte: amount } },
          { $inc: { remaining: -amount } },
          { session },
        );
        // Spent elsewhere since it was read: nothing of this transaction stands, and the cron asks again.
        if (result.modifiedCount !== 1) throw new Error("The balance changed meanwhile");
      }
      const account = await StoreCreditAccount.findOneAndUpdate(
        { customerId: record.customer, currency: record.currency },
        { $set: { balance: toMajor(balanceMinor - taken, exponent) } },
        { upsert: true, returnDocument: "after", session },
      ).lean<{ _id: mongoose.Types.ObjectId } | null>();
      if (!account) throw new Error("Store credit account could not be opened");
      await StoreCreditTransaction.create(
        [
          {
            accountId: account._id,
            customerId: record.customer,
            currency: record.currency,
            type: "redeem",
            status: "spent",
            source: SOURCE,
            amount: toMajor(taken, exponent),
            lots: takes.map((take) => ({ lotId: take.id, amount: toMajor(take.amountMinor, exponent) })),
            orderId: record.order,
            note: `Balance cashback taken back, order ${record.orderNumber} refunded`,
            createdBy: "esim-cashback",
            idempotencyKey: takeKey(record.order, record.takenMinor),
          },
        ],
        { session },
      );
    }
    await audit(systemActor(), {
      action: "UPDATE",
      resource: "storeCredit",
      resourceId: String(record.lot),
      resourceName: String(record.customer),
      changes: {
        before: { balanceMinor, takenMinor: record.takenMinor },
        after: { customerId: String(record.customer), orderId: String(record.order), balanceMinor: balanceMinor - taken, takenMinor: record.takenMinor + taken, shortMinor: record.shortMinor + short, currency: record.currency },
        summary: `Took back ${toMajor(taken, exponent).toFixed(exponent)} ${record.currency} balance cashback: order ${record.orderNumber} was refunded`,
      },
    });
    return { record, taken, short };
  }).catch((error) => {
    if (isDuplicate(error)) return null;
    throw error;
  });
  if (!moved) return 0;

  if (moved.taken > 0) await bookCashback(moved.record).catch((error) => console.error(`[esim] cashback take-back of order ${moved.record.orderNumber} not booked yet:`, error));
  if (moved.short > 0) {
    await notifyAdminsPaymentAnomaly({
      title: "Balance cashback to take back",
      message: `Order ${moved.record.orderNumber} was refunded after its balance cashback was given, and the balance could not cover it. Take ${toMajor(moved.short, exponent).toFixed(exponent)} ${moved.record.currency} back from the customer's balance by hand, or let it stand.`,
      dedupeKey: `esim-cashback-short:${moved.record.order}:${moved.record.takenMinor + moved.taken}:${moved.record.shortMinor + moved.short}`,
      link: `/admin/customers/${moved.record.customer}`,
    }).catch(console.error);
  }
  return moved.taken;
}

/**
 * Books what the cashback moved: a promotion the store owes as credit, and
 * the reverse for each take-back. Every entry has its own key, so booking
 * again adds nothing.
 */
async function bookCashback(cashback: Pick<IEsimCashback, "_id" | "order" | "orderNumber">) {
  // Cleared first: a take-back during the booking sets it again and is booked by the next run.
  await EsimCashback.updateOne({ _id: cashback._id }, { $set: { unbooked: false } });
  try {
    const rows = await StoreCreditTransaction.find({ orderId: cashback.order, source: SOURCE })
      .select({ type: 1, amount: 1, currency: 1, createdAt: 1 })
      .lean<Array<{ _id: mongoose.Types.ObjectId; type: string; amount: number; currency: string; createdAt: Date }>>();
    await postLedgerEntries(
      rows.map((row) => {
        const given = row.type === "issue";
        return {
          date: new Date(row.createdAt),
          book: LEDGER_BOOK.OWN,
          debit: given ? LEDGER_ACCOUNT.PROMOTIONS : LEDGER_ACCOUNT.STORE_CREDIT_PAYABLE,
          credit: given ? LEDGER_ACCOUNT.STORE_CREDIT_PAYABLE : LEDGER_ACCOUNT.PROMOTIONS,
          amount: row.amount,
          currency: row.currency,
          source: { kind: "store_credit" as const, id: row._id, ref: cashback.orderNumber },
          note: given ? "Balance cashback given" : "Balance cashback taken back",
          key: postingKey("store_credit", row._id, SOURCE),
        };
      }),
      { strict: true },
    );
  } catch (error) {
    await EsimCashback.updateOne({ _id: cashback._id }, { $set: { unbooked: true } }).catch(console.error);
    throw error;
  }
}

/**
 * What the live paths missed, every minute with the fulfilment cron: paid
 * orders with no cashback yet (settled another way — cash on delivery — or
 * the work after the response was lost), refunds whose cashback is still to
 * be taken back, and movements not in the ledger.
 */
export async function runCashbackSweep(): Promise<{ given: number; takenBack: number }> {
  const result = { given: 0, takenBack: 0 };
  const recent = { $gte: new Date(Date.now() - SWEEP_WINDOW_MS) };
  const settings = (await getEsimSettings()).cashback;
  const since = settings?.since ? new Date(settings.since) : null;
  const attempt = async (label: string, work: () => Promise<unknown>) => {
    try {
      await work();
    } catch (error) {
      console.error(`[esim] cashback sweep, ${label}:`, error);
    }
  };

  if (offeredPercent(settings) !== null && since) {
    const paid = await Order.find({ updatedAt: recent, paymentStatus: { $in: SETTLED_PAYMENT_STATUSES }, "storeCredit.state": "spent", "storeCredit.applied": { $gt: 0 } })
      .select({ paidAt: 1, createdAt: 1 })
      .lean<Array<{ _id: mongoose.Types.ObjectId; paidAt?: Date | null; createdAt: Date }>>();
    // Paid before the offer began: nothing was promised.
    const due = paid.filter((order) => new Date(order.paidAt ?? order.createdAt) >= since);
    const done = new Set((await EsimCashback.distinct("order", { order: { $in: due.map((order) => order._id) } })).map(String));
    for (const order of due) {
      if (done.has(String(order._id))) continue;
      await attempt(`giving ${order._id}`, async () => {
        if ((await giveCashback(order._id)) > 0) result.given += 1;
      });
    }
  }

  // Also with the offer switched off: what was given is still taken back.
  const refunded = await Order.find({ updatedAt: recent, "storeCredit.applied": { $gt: 0 }, $or: [{ refundedTotal: { $gt: 0 } }, { status: ORDER_STATUS.CANCELLED }] })
    .select({ _id: 1 })
    .lean<Array<{ _id: mongoose.Types.ObjectId }>>();
  for (const orderId of await EsimCashback.distinct("order", { order: { $in: refunded.map((order) => order._id) } })) {
    await attempt(`taking back ${orderId}`, async () => {
      if ((await takeBackCashback(orderId, { settle: true })) > 0) result.takenBack += 1;
    });
  }

  for (const cashback of await EsimCashback.find({ unbooked: true }).limit(100).lean<IEsimCashback[]>()) {
    await attempt(`booking ${cashback.order}`, () => bookCashback(cashback));
  }
  return result;
}
