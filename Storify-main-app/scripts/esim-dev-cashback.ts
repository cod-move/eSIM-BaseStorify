/**
 * End-to-end check of the balance cashback (patch P97) against a development
 * database that is a replica set — nothing is charged, no supplier is called.
 *
 *   pnpm exec tsx --env-file-if-exists=.env --require ./scripts/lib/finance-cli.cjs \
 *     scripts/esim-dev-cashback.ts
 *
 * Gives cashback on an order paid with the balance (twice at once: given
 * once), takes it back over two partial refunds, checks the balance, the
 * history rows and the ledger. Puts the cashback setting back and removes
 * everything it created. Refuses to run with NODE_ENV=production.
 */
import assert from "node:assert/strict";
import { connectDB, disconnectDB, mongoose } from "@/lib/db";
import { Order, User } from "@/models";

const tag = `e2e-cashback-${Date.now()}`;
const shopper = new mongoose.Types.ObjectId();
const orderId = new mongoose.Types.ObjectId();

async function run() {
  const { giveCashback, takeBackCashback } = await import("@/lib/esim/wallet/cashback");
  const { issueStoreCredit, storeCreditSummary } = await import("@/lib/store-credit/store-credit");
  const { StoreCreditTransaction } = await import("@/models/store-credit.model");
  const { EsimSettings } = await import("@/models/esim-pricing.model");
  const db = mongoose.connection.db!;
  const balance = async () => (await storeCreditSummary(String(shopper))).find((entry) => entry.currency === "USD")?.balance ?? 0;
  const rows = () => StoreCreditTransaction.find({ orderId, source: "wallet_cashback" }).sort({ createdAt: 1 }).lean();

  await User.collection.insertOne({ _id: shopper, email: `${tag}@esim.test`, name: "E2E Shopper", role: "customer", emailVerified: true, createdAt: new Date(), updatedAt: new Date() });
  await Order.collection.insertOne({
    _id: orderId, orderNumber: tag, status: "processing", paymentStatus: "paid", channel: "online", currency: "USD", customerId: shopper,
    total: 33.33, items: [{ price: 33.33, quantity: 1, lineAttributes: { topup: tag } }], storeCredit: { applied: 33.33, holdKey: tag, state: "spent" }, paidAt: new Date(), createdAt: new Date(), updatedAt: new Date(),
  });
  await EsimSettings.updateOne({ key: "default" }, { $set: { cashback: { enabled: true, percentBp: 500, since: new Date() } } }, { upsert: true });

  const given = await Promise.allSettled([giveCashback(orderId), giveCashback(orderId)]);
  await giveCashback(orderId);
  assert.equal((await rows()).length, 1, JSON.stringify(given));
  assert.equal(await balance(), 1.66);
  console.log("✓ 5% of 33.33 is 1.66, given once");

  const refund = async (amount: number) => {
    await issueStoreCredit({ customerId: String(shopper), currency: "USD", amount, source: "order_refund_restore", orderId, createdBy: "e2e", idempotencyKey: `${tag}:refund:${amount}` });
    await Order.collection.updateOne({ _id: orderId }, { $inc: { refundedTotal: amount, "storeCredit.refunded": amount }, $set: { paymentStatus: "partially_refunded" } });
  };
  await refund(11.11);
  assert.equal(await takeBackCashback(orderId), 55);
  assert.equal(await takeBackCashback(orderId), 0);
  await refund(22.22);
  await Promise.allSettled([takeBackCashback(orderId), takeBackCashback(orderId)]);
  await takeBackCashback(orderId, { settle: true });
  assert.equal(await balance(), 33.33);
  assert.deepEqual((await rows()).filter((row) => row.type === "redeem").map((row) => row.amount), [0.55, 1.11]);
  console.log("✓ two partial refunds take back 0.55 and 1.11, no more");

  const ids = (await rows()).map((row) => row._id);
  const entries = await db.collection("ledgerentries").find({ "source.id": { $in: ids } }).toArray();
  assert.deepEqual(entries.map((entry) => [entry.debit, entry.amount]).sort((a, b) => a[1] - b[1]), [["store_credit_payable", 0.55], ["store_credit_payable", 1.11], ["promotions", 1.66]]);
  console.log("✓ booked as a promotion and its reverse");
}

async function cleanup() {
  const db = mongoose.connection.db!;
  const ids = (await db.collection("storecredittransactions").find({ customerId: shopper }).project({ _id: 1 }).toArray()).map((row) => row._id);
  await db.collection("ledgerentries").deleteMany({ "source.id": { $in: ids } });
  await db.collection("audit_logs").deleteMany({ resourceId: { $in: ids.map(String) } });
  await db.collection("notifications").deleteMany({ userId: { $in: [shopper, String(shopper)] as never[] } });
  for (const name of ["storecreditaccounts", "storecredittransactions"]) await db.collection(name).deleteMany({ customerId: shopper });
  await db.collection("esimcashbacks").deleteMany({ customer: shopper });
  await Order.collection.deleteOne({ _id: orderId });
  await User.collection.deleteOne({ _id: shopper });
}

async function main() {
  if (process.env.NODE_ENV === "production") throw new Error("Refusing to run against production");
  await connectDB();
  const { EsimSettings } = await import("@/models/esim-pricing.model");
  const before = await EsimSettings.collection.findOne({ key: "default" });
  try {
    await run();
  } finally {
    if (!before) await EsimSettings.collection.deleteOne({ key: "default" });
    else if (before.cashback) await EsimSettings.collection.updateOne({ key: "default" }, { $set: { cashback: before.cashback } });
    else await EsimSettings.collection.updateOne({ key: "default" }, { $unset: { cashback: "" } });
    await cleanup().catch((error) => console.error("cleanup failed:", error));
  }
}

main()
  .catch((error) => {
    console.error("FAILED:", error instanceof Error ? (error.stack ?? error.message) : error);
    process.exitCode = 1;
  })
  .finally(() => disconnectDB());
