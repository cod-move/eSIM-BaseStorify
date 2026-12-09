/**
 * End-to-end check of paying in another currency against a development
 * database, with the fake gateway — no money moves.
 *
 *   pnpm exec tsx --env-file-if-exists=.env --require ./scripts/lib/finance-cli.cjs \
 *     scripts/esim-dev-pay-currency.ts
 *
 * EUR is switched on (GBP too, which no method takes); a wallet top-up of
 * 25.00 USD is checked out with "extension"; a try from the app that names no
 * currency is in USD, one from the web in the default EUR (converted at the
 * rate plus the markup, the USD amount and rate kept); a notice for the EUR
 * amount settles the order, which stays 25.00 USD. Removes what it created.
 */
import assert from "node:assert/strict";
import { connectDB, disconnectDB, mongoose } from "@/lib/db";
import { Cart, CheckoutAttempt, Order, User } from "@/models";
import { getEsimSettings } from "@/models/esim-pricing.model";
import { EsimPayment, EsimPaymentMethod } from "@/models/esim-payment.model";
import { keepTopupProductAsItWas } from "./lib/esim-topup-product";

const tag = `e2e-pay-${Date.now()}`;
const SECRET = "e2e-fake-secret";
/** The fake gateway signs its fields, not the raw body. */
const NOTICE = { raw: "", headers: {}, now: Date.now() };
type Id = mongoose.Types.ObjectId;
const created = { users: [] as Id[], orders: [] as Id[], attempts: [] as unknown[], refs: [] as string[] };
let walletBefore: unknown = undefined;
let methodBefore: Record<string, unknown> | null | undefined = undefined;
let payCurrencyBefore: unknown = undefined;
const startedAt = new Date();
const email = `${tag}@esim.test`;
let counterExisted = true;

async function counts() {
  const db = mongoose.connection.db!;
  const names = (await db.listCollections().toArray()).map((collection) => collection.name).sort();
  return new Map(await Promise.all(names.map(async (name) => [name, await db.collection(name).countDocuments()] as const)));
}

async function run() {
  const { ensureWalletProduct } = await import("@/lib/esim/wallet/product");
  const { addCartLine } = await import("@/lib/cart/cart-service");
  const { prepareCheckout } = await import("@/lib/checkout/prepare-checkout");
  const { startExtensionCheckout } = await import("@/lib/esim/payments/checkout");
  const service = await import("@/lib/esim/payments/service");
  const { updatePaymentMethod } = await import("@/lib/esim/admin/payments");
  const { fakeNoticeBody } = await import("@/lib/esim/payments/plugins/fake");
  const { savePayCurrencySettings, payCurrencyOffer } = await import("@/lib/esim/payments/pay-currency-service");
  const { convertMinor } = await import("@/lib/esim/payments/pay-currency");

  methodBefore = await EsimPaymentMethod.collection.findOne({ code: "fake-pay" });
  await EsimPaymentMethod.deleteOne({ code: "fake-pay" });
  await updatePaymentMethod("fake-pay", { status: "active", credentials: { secret: SECRET } });

  const settings = await getEsimSettings();
  walletBefore = settings.toObject().wallet;
  payCurrencyBefore = settings.toObject().payCurrency ?? null;
  settings.wallet = { enabled: true, minMinor: 500, maxMinor: 100_000, feeFixedMinor: 0, feePercent: 0 };
  await settings.save();
  await savePayCurrencySettings({ enabled: ["EUR", "GBP"], defaultCurrency: "EUR", markupPercent: 2 });
  const offer = await payCurrencyOffer();
  const eur = offer?.currencies.find((option) => option.code === "EUR");
  assert.ok(eur && eur.methods.includes("fake-pay"), "EUR offered for the fake method");
  assert.ok(!offer?.currencies.some((option) => option.code === "GBP"), "GBP: no method takes it, not offered");
  assert.equal(offer?.defaultCurrency, "EUR");
  console.log(`✓ offer: EUR at 1 USD = ${eur.perUsd.toFixed(4)} (2% included); GBP left out, no method takes it`);

  const product = await ensureWalletProduct();
  const { insertedId: shopper } = await User.collection.insertOne({ email, name: "E2E Payer", role: "customer", emailVerified: true, createdAt: new Date(), updatedAt: new Date() });
  created.users.push(shopper as Id);
  const userId = String(shopper);
  await addCartLine({ userId }, { productId: product.productId, variantId: product.variantId, quantity: 1, lineAttributes: { wallet: 2500 } });
  const body = {
    paymentMethod: "extension" as const,
    email,
    useStoreCredit: false,
    fulfillmentMethod: "delivery" as const,
    billingAddress: { fullName: "E2E Payer", firstName: "E2E", lastName: "Payer", street: "1 Test Street", city: "London", state: "", postalCode: "N1", country: "GB" },
  };
  const context = { user: { id: userId, email, name: "E2E Payer" }, clientIp: "127.0.0.1", origin: "http://localhost:3000" };
  const draft = await prepareCheckout(body as never, context as never, { mode: "place" });
  const start = await startExtensionCheckout(draft, { pageUrl: (ref) => `http://localhost:3000/esim/pay/${ref}`, request: { clientIp: "127.0.0.1", userAgent: "e2e" } });
  created.attempts.push(start.record.id);
  created.refs.push(start.reference);
  const page = await service.paymentPage(start.reference);
  assert.equal(page?.amountMinor, 2500);
  assert.ok(page?.payCurrencies?.currencies.some((option) => option.code === "EUR"), "the page offers EUR");

  const ctx = { origin: "http://localhost:3000", clientIp: "127.0.0.1", userAgent: "e2e", locale: "en" };
  // The app that did not say: USD.
  const app = await service.startPayment(start.reference, "fake-pay", { ...ctx, app: true });
  const appRow = await EsimPayment.findOne({ reference: app.reference }).lean();
  assert.equal(appRow?.currency, "USD");
  assert.equal(appRow?.amountMinor, 2500);
  assert.equal(appRow?.base, undefined);
  // The web, nothing asked: the admin's default.
  const web = await service.startPayment(start.reference, "fake-pay", ctx);
  const webRow = await EsimPayment.findOne({ reference: web.reference }).lean();
  const expected = convertMinor(2500, eur.perUsd);
  assert.equal(webRow?.currency, "EUR");
  assert.equal(webRow?.amountMinor, expected);
  assert.deepEqual({ ...webRow?.base }, { amountMinor: 2500, currency: "USD" });
  assert.ok(Math.abs((webRow?.fx?.perUsd ?? 0) - eur.perUsd) < 1e-9);
  // Asked for USD, or for a currency not offered: USD.
  const usd = await service.startPayment(start.reference, "fake-pay", { ...ctx, payCurrency: "GBP" });
  assert.equal((await EsimPayment.findOne({ reference: usd.reference }).lean())?.currency, "USD");
  assert.equal(usd.reference, app.reference, "the USD try is reused");
  const eurAgain = await service.startPayment(start.reference, "fake-pay", { ...ctx, payCurrency: "EUR" });
  assert.equal(eurAgain.reference, web.reference, "the EUR try is reused");
  console.log(`✓ start: app without a currency → 25.00 USD; web → ${(expected / 100).toFixed(2)} EUR, the USD amount and rate kept; GBP asked → USD`);

  // The gateway reports the EUR amount: accepted, and the order is in USD.
  const wrong = fakeNoticeBody({ reference: web.reference, state: "paid", amountMinor: 2500, currency: "EUR" }, SECRET);
  assert.equal((await service.receiveNotice("fake-pay", wrong, NOTICE)).accepted, false, "the USD figure in EUR is wrong");
  const paid = fakeNoticeBody({ reference: web.reference, state: "paid", amountMinor: expected, currency: "EUR" }, SECRET);
  assert.deepEqual(await service.receiveNotice("fake-pay", paid, NOTICE), { accepted: true, text: "ok" });
  const payment = await EsimPayment.findOne({ reference: web.reference }).lean();
  assert.equal(payment?.settlement?.outcome, "order");
  const order = await Order.findById(payment?.settlement?.orderId).lean<{ _id: Id; orderNumber: string; total: number; currency?: string; paymentId: string }>();
  assert.ok(order);
  created.orders.push(order._id);
  assert.equal(order.total, 25);
  assert.equal(order.paymentId, web.reference);
  console.log(`✓ paid ${(expected / 100).toFixed(2)} EUR → order ${order.orderNumber} for 25.00 USD`);
  console.log("All payment currency checks passed.");
}

async function cleanup() {
  const db = mongoose.connection.db!;
  const orders = created.orders;
  const users = [...created.users, ...created.users.map(String)];
  const byTag = new RegExp(tag);
  const payments = await EsimPayment.find({ checkoutRef: { $in: created.refs } }).select("reference").lean();
  const references = payments.map((payment) => payment.reference);
  for (const name of ["storecreditaccounts", "storecredittransactions"]) {
    await db.collection(name).deleteMany({ customerId: { $in: created.users } }).catch(() => undefined);
  }
  for (const name of ["paymenttransactions", "ledgerentries", "financeoperations"]) {
    await db.collection(name).deleteMany({ $or: [{ orderId: { $in: orders } }, { "metadata.orderId": { $in: orders.map(String) } }] }).catch(() => undefined);
  }
  await db.collection("ledgerentries").deleteMany({ "source.id": { $in: [...orders, ...orders.map(String)] } }).catch(() => undefined);
  await db.collection("collectionreceipts").deleteMany({ orderId: { $in: [...orders, ...orders.map(String)] } }).catch(() => undefined);
  await db.collection("notifications").deleteMany({ "data.orderId": { $in: orders.map(String) } }).catch(() => undefined);
  await db.collection("abandonedcheckouts").deleteMany({ email }).catch(() => undefined);
  await db.collection("customerprofiles").deleteMany({ userId: { $in: users } }).catch(() => undefined);
  // The order number counter, when this run made the first order.
  if (!counterExisted) await db.collection("counters").deleteOne({ _id: "online_order:ORD" as never }).catch(() => undefined);
  await db.collection("esimfulfillments").deleteMany({ orderId: { $in: orders } }).catch(() => undefined);
  await db.collection("audit_logs").deleteMany({ $or: [{ resourceName: byTag }, { resourceId: { $in: orders.map(String) } }, { "metadata.orderId": { $in: orders.map(String) } }] }).catch(() => undefined);
  await db.collection("notifications").deleteMany({
    $or: [{ message: byTag }, { title: byTag }, { userId: { $in: users } }, ...references.map((reference) => ({ message: new RegExp(reference) })), { createdAt: { $gte: startedAt }, title: /Test payment/ }],
  }).catch(() => undefined);
  await db.collection("emailjobs").deleteMany({ $or: [{ subject: byTag }, { to: byTag }] }).catch(() => undefined);
  await db.collection("checkoutpaymentevents").deleteMany({ createdAt: { $gte: startedAt } }).catch(() => undefined);
  await EsimPayment.deleteMany({ checkoutRef: { $in: created.refs } });
  await CheckoutAttempt.collection.deleteMany({ "gateway.extensionReference": { $in: created.refs } });
  await Cart.collection.deleteMany({ userId: { $in: users } });
  await Order.collection.deleteMany({ _id: { $in: orders } });
  await db.collection("customers").deleteMany({ $or: [{ email }, { userId: { $in: users } }] }).catch(() => undefined);
  await User.collection.deleteMany({ _id: { $in: created.users } });
  if (methodBefore !== undefined) {
    await EsimPaymentMethod.collection.deleteOne({ code: "fake-pay" });
    if (methodBefore) await EsimPaymentMethod.collection.insertOne(methodBefore);
  }
  if (payCurrencyBefore !== undefined) {
    await mongoose.connection.db!.collection("esimsettings").updateOne({ key: "default" }, payCurrencyBefore ? { $set: { payCurrency: payCurrencyBefore } } : { $unset: { payCurrency: "" } });
  }
  if (walletBefore !== undefined) {
    await db.collection("esimsettings").updateOne({ key: "default" }, walletBefore ? { $set: { wallet: walletBefore } } : { $unset: { wallet: "" } });
  }
}

async function main() {
  if (process.env.NODE_ENV === "production") throw new Error("Refusing to run against production");
  await connectDB();
  const before = await counts();
  counterExisted = Boolean(await mongoose.connection.db!.collection("counters").findOne({ _id: "online_order:ORD" as never }));
  const restoreProducts = await keepTopupProductAsItWas();
  try {
    await run();
  } finally {
    await cleanup().catch((error) => console.error("cleanup failed:", error));
    await restoreProducts().catch((error) => console.error("product cleanup failed:", error));
    const after = await counts();
    const changed = [...new Set([...before.keys(), ...after.keys()])]
      .filter((name) => (before.get(name) ?? 0) !== (after.get(name) ?? 0))
      .map((name) => `${name}: ${before.get(name) ?? 0} → ${after.get(name) ?? 0}`);
    console.log(changed.length ? `Collections changed:\n  ${changed.join("\n  ")}` : "Cleanup left every collection as it was.");
  }
}

main()
  .catch((error) => {
    console.error("FAILED:", error instanceof Error ? error.stack ?? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => disconnectDB());
