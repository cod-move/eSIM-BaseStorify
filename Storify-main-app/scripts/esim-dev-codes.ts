/**
 * End-to-end check of card codes (卡密) against a development database.
 *
 *   pnpm exec tsx --env-file-if-exists=.env --require ./scripts/lib/finance-cli.cjs \
 *     scripts/esim-dev-codes.ts
 *
 * Two test products of the script's own (one with two variants, one without),
 * set up as codes; an import checked then made (a repeat in the paste and a
 * code already in stock skipped); the cart and checkout refusing more units
 * than codes left; a paid order handed its codes, emailed, shown on the order
 * page and to its buyer only (each showing counted), its sold-out line waiting
 * until codes are imported and the order then closed as delivered; a second
 * order given up on and refunded to store credit; voiding, the low-stock
 * alert, an admin showing a code. Then a sub-merchant's own product: set up
 * and stocked in the merchant's scope only (another merchant and the admin
 * set-up refused), its sold-out notice to the merchant, its waiting unit on a
 * two-seller order given up and refunded off that merchant alone
 * (`refundAllocation`), and the admin list naming the merchant. Removes everything it created and reports
 * any collection whose document count changed. Refuses to run with
 * NODE_ENV=production.
 */
import assert from "node:assert/strict";
import { connectDB, disconnectDB, mongoose } from "@/lib/db";
import { Order, Product, User, Vendor } from "@/models";
import { PaymentTransaction } from "@/models/payment-transaction.model";
import { EsimCode, EsimCodeOrder, EsimCodeProduct } from "@/models/esim-code.model";

const tag = `e2e-codes-${Date.now()}`;
type Id = mongoose.Types.ObjectId;
const { ObjectId } = mongoose.Types;
const created = { users: [] as Id[], orders: [] as Id[], products: [] as Id[], pools: [] as Id[], vendors: [] as Id[] };

async function counts() {
  const db = mongoose.connection.db!;
  const names = (await db.listCollections().toArray()).map((collection) => collection.name).sort();
  return new Map(await Promise.all(names.map(async (name) => [name, await db.collection(name).countDocuments()] as const)));
}

async function shopper(n: number) {
  const { insertedId } = await User.collection.insertOne({
    email: `${tag}-${n}@esim.test`,
    name: `E2E Shopper ${n}`,
    role: "customer",
    emailVerified: true,
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  created.users.push(insertedId as Id);
  return insertedId as Id;
}

async function merchant(n: number) {
  const userId = await shopper(100 + n);
  await User.collection.updateOne({ _id: userId }, { $set: { role: "vendor" } });
  const { insertedId } = await Vendor.collection.insertOne({ userId, storeName: `${tag} Shop ${n}`, slug: `${tag}-shop-${n}`, status: "approved", createdAt: new Date(), updatedAt: new Date() });
  created.vendors.push(insertedId as Id);
  return { vendorId: insertedId as Id, userId };
}

async function product(name: string, variants: string[], seller?: Id) {
  const { insertedId } = await Product.collection.insertOne({
    vendorId: seller ?? new ObjectId(),
    productSource: seller ? "vendor" : "admin",
    name: `${tag} ${name}`,
    slug: `${tag}-${name.toLowerCase().replace(/\W+/g, "-")}`,
    status: "draft",
    price: 10,
    stock: 0,
    shipping: { isPhysicalProduct: false },
    variants: variants.map((variant) => ({ _id: new ObjectId(), name: variant, price: 10, stock: 0 })),
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  created.products.push(insertedId as Id);
  return (await Product.collection.findOne({ _id: insertedId })) as unknown as { _id: Id; variants: Array<{ _id: Id; name: string }> };
}

async function paidOrder(customerId: Id, lines: Array<{ productId: Id; variantId?: Id; vendorId?: Id; quantity: number; price: number; name: string }>) {
  const platform = new ObjectId();
  const sellers = [...new Set(lines.map((line) => String(line.vendorId ?? platform)))].map((id) => new ObjectId(id));
  const total = lines.reduce((sum, line) => sum + line.price * line.quantity, 0);
  const { insertedId } = await Order.collection.insertOne({
    orderNumber: `${tag}-${created.orders.length + 1}`,
    customerId,
    status: "processing",
    paymentStatus: "paid",
    paymentMethod: "stripe",
    channel: "online",
    currency: "USD",
    subtotal: total,
    discount: 0,
    tax: 0,
    shippingCost: 0,
    total,
    items: lines.map((line) => ({ sku: "CODE", ...line, vendorId: line.vendorId ?? platform })),
    subOrders: sellers.map((vendorId) => {
      const subtotal = lines.filter((line) => String(line.vendorId ?? platform) === String(vendorId)).reduce((sum, line) => sum + line.price * line.quantity, 0);
      return { _id: new ObjectId(), vendorId, status: "processing", items: [], subtotal, commission: 0, vendorEarnings: subtotal, shippingCost: 0, tax: 0 };
    }),
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  created.orders.push(insertedId as Id);
  return String(insertedId);
}

async function refused(task: () => Promise<unknown>, pattern: RegExp, what: string) {
  await assert.rejects(task, (error: Error) => pattern.test(error.message), what);
}

async function run() {
  const admin = await import("@/lib/esim/admin/codes");
  const { esimCartLine, esimLinePrices } = await import("@/lib/esim/cart");
  const { esimQueueOrder, esimFulfilOrder } = await import("@/lib/esim/fulfillment");
  const { processCodeJobs } = await import("@/lib/esim/codes/fulfil");
  const { settleOrderDelivery } = await import("@/lib/esim/fulfillment/delivery");
  const { listShopperCodes, revealShopperCode } = await import("@/lib/esim/codes/shopper");
  const { orderEsimUnits } = await import("@/lib/esim/orders/order-panel");

  const gift = await product("Gift card", ["10", "20"]);
  const game = await product("Game key", []);
  const [ten, twenty] = gift.variants;

  const found = await admin.searchCodeProducts(tag);
  assert.equal(found.length, 2, "both test products found");
  assert.equal(found.find((entry) => entry.id === String(gift._id))?.variants.length, 2);
  const tenPool = await admin.createCodePool({ productId: String(gift._id), variantId: String(ten._id), instructions: "Redeem at example.test", lowStockAt: 2 });
  const gamePool = await admin.createCodePool({ productId: String(game._id) });
  created.pools.push(new ObjectId(tenPool.id), new ObjectId(gamePool.id));
  await refused(() => admin.createCodePool({ productId: String(game._id) }), /already sold as codes/, "one set-up per product and variant");
  console.log("✓ products found and set up as codes; a second set-up of the same product refused");

  const check = await admin.importCodes(tenPool.id, "A1\nA2\na1\n\nA3\n", { dryRun: true });
  assert.deepEqual([check.added, check.existing, check.repeated], [3, 0, [3]]);
  assert.equal(await EsimCode.countDocuments({ pool: tenPool.id }), 0, "a check writes nothing");
  assert.equal((await admin.importCodes(tenPool.id, "A1\nA2\na1\nA3", { batch: tag })).added, 3);
  const again = await admin.importCodes(tenPool.id, "A3\nA4", { batch: tag });
  assert.deepEqual([again.added, again.existing], [1, 1]);
  const stored = await EsimCode.findOne({ pool: tenPool.id }).select("+secret").lean();
  assert.ok(stored && !JSON.stringify(stored.secret).includes("A1") && stored.hint === "••••", "codes are stored encrypted; short ones fully hidden");
  console.log("✓ import: checked first, a repeat in the paste and a code already in stock skipped, stored encrypted");

  await refused(() => esimCartLine({ productId: gift._id, variantId: ten._id, quantity: 5 }), /Only 4 left/, "more units than codes");
  assert.equal(await esimCartLine({ productId: gift._id, variantId: ten._id, quantity: 4 }), null, "an ordinary line otherwise");
  assert.equal(await esimCartLine({ productId: gift._id, variantId: twenty._id, quantity: 9 }), null, "a variant without codes is not limited");
  await refused(() => esimCartLine({ productId: game._id, quantity: 1 }), /sold out/, "no codes at all");
  await refused(
    () => esimLinePrices([{ productId: { _id: gift._id }, variantId: ten._id, quantity: 3 }, { productId: { _id: gift._id }, variantId: ten._id, quantity: 2 }]),
    /Only 4 left/,
    "checkout sums the lines of one stock",
  );
  console.log("✓ cart and checkout refuse more units than codes left (lines of one stock summed)");

  const alice = await shopper(1);
  const bob = await shopper(2);
  const order1 = await paidOrder(alice, [
    { productId: gift._id, variantId: ten._id, quantity: 2, price: 10, name: `${tag} Gift card` },
    { productId: game._id, quantity: 1, price: 5, name: `${tag} Game key` },
  ]);
  assert.equal(await esimQueueOrder(order1), 3, "one job per unit");
  assert.equal(await esimQueueOrder(order1), 0, "queued once");
  await esimFulfilOrder(order1);
  const jobs1 = await EsimCodeOrder.find({ order: order1 }).sort({ lineIndex: 1, unit: 1 }).lean();
  assert.deepEqual(jobs1.map((job) => [job.state, job.waitingStock]), [["fulfilled", false], ["fulfilled", false], ["queued", true]]);
  assert.ok(jobs1[0].deliveredAt && jobs1[1].deliveredAt, "handed-out codes emailed without waiting for the rest");
  assert.equal((await Order.findById(order1).lean())?.status, "processing", "not delivered while a code is missing");
  assert.equal(await EsimCode.countDocuments({ pool: tenPool.id, status: "sold", order: order1 }), 2);
  await esimFulfilOrder(order1);
  assert.equal(await EsimCode.countDocuments({ pool: tenPool.id, status: "sold" }), 2, "a re-run takes no more codes");
  console.log("✓ paid order: two codes handed out and emailed, the sold-out line waits, a re-run takes nothing more");

  const panel = await orderEsimUnits(order1, { shopperId: String(alice) });
  assert.equal(panel?.filter((unit) => unit.kind === "code").length, 3);
  assert.equal(panel?.filter((unit) => unit.codeUnitId).length, 2);
  assert.equal(await orderEsimUnits(order1, { shopperId: String(bob) }), null, "another shopper sees nothing");
  const mine = await listShopperCodes(String(alice));
  assert.equal(mine.length, 2);
  assert.ok(mine.every((code) => code.instructions === "Redeem at example.test" && code.hint === "••••"));
  const unit = jobs1[0];
  assert.equal(await revealShopperCode(String(alice), String(unit._id)), "A1", "oldest code first");
  assert.equal(await revealShopperCode(String(alice), String(unit._id)), "A1");
  assert.equal(await revealShopperCode(String(bob), String(unit._id)), null, "not to another shopper");
  const viewed = await EsimCode.findOne({ job: unit._id }).lean();
  assert.equal(viewed?.views, 2);
  assert.ok(viewed?.firstViewedAt);
  console.log("✓ order page and the buyer's list show hints only; the code to its buyer alone, each showing counted");

  await admin.importCodes(gamePool.id, "GAME-0001-XYZ", { batch: tag });
  const filled = await processCodeJobs({ limit: 200 });
  assert.ok(filled.orders.includes(order1));
  assert.equal(await settleOrderDelivery(order1), "delivered");
  assert.equal((await Order.findById(order1).lean())?.status, "delivered", "every line handed out: delivered");
  console.log("✓ codes imported: the waiting line got its code and the order closed as delivered");

  const order2 = await paidOrder(bob, [{ productId: game._id, quantity: 1, price: 5, name: `${tag} Game key` }]);
  await esimQueueOrder(order2);
  await esimFulfilOrder(order2);
  const waiting = await admin.listWaitingCodeUnits();
  const bobUnit = waiting.find((entry) => entry.orderId === order2);
  assert.ok(bobUnit, "listed as waiting");
  const gaveUp = await admin.giveUpWaitingUnit(bobUnit.id);
  assert.equal(gaveUp.outcome, "failed");
  const bobJob = await EsimCodeOrder.findById(bobUnit.id).lean();
  assert.equal(bobJob?.refund?.state, "done");
  assert.equal(bobJob?.refund?.amount, 5, "the unit's price back to store credit");
  console.log("✓ a waiting unit given up on: refunded 5.00 to store credit");

  const list = await admin.listCodes(tenPool.id, { status: "available" });
  assert.equal(list.total, 2);
  assert.equal((await admin.voidCodes([list.rows[0].id, String(jobs1[0].code)], "test")).length, 1, "only an unsold code is voided");
  const pool = await EsimCodeProduct.findById(tenPool.id).lean();
  assert.ok(pool?.lowStockNotifiedAt, "low-stock alert sent once at 2 left");
  assert.equal((await admin.revealCode(String(jobs1[1].code))).code, "A2");
  await refused(() => admin.deleteCodePool(tenPool.id), /were sold/, "a stock with sales is switched off, not removed");
  const pools = await admin.listCodePools();
  const row = pools.find((entry) => entry.id === tenPool.id);
  assert.deepEqual([row?.available, row?.sold, row?.void], [1, 2, 1]);
  console.log("✓ void (unsold only), low-stock alert, admin reveal, removal refused after sales, counts");

  // A sub-merchant's own card codes.
  const shopA = await merchant(1);
  const shopB = await merchant(2);
  const scopeA = { kind: "vendor" as const, vendor: shopA.vendorId };
  const scopeB = { kind: "vendor" as const, vendor: shopB.vendorId };
  const voucher = await product("Shop voucher", [], shopA.vendorId);
  assert.deepEqual((await admin.searchCodeProducts(tag, scopeA)).map((entry) => entry.id), [String(voucher._id)], "a merchant finds only its own products");
  assert.ok(!(await admin.searchCodeProducts(tag)).some((entry) => entry.id === String(voucher._id)), "the admin search offers platform products only");
  assert.equal((await admin.searchCodeProducts(tag, scopeB)).length, 0);
  await refused(() => admin.createCodePool({ productId: String(voucher._id) }), /sub-merchant/, "the admin cannot set up a merchant's product");
  await refused(() => admin.createCodePool({ productId: String(game._id) }, scopeA), /Unknown product/, "a merchant cannot set up the platform's product");
  const voucherPool = await admin.createCodePool({ productId: String(voucher._id), instructions: "Use at the shop" }, scopeA);
  created.pools.push(new ObjectId(voucherPool.id));
  assert.equal(String((await EsimCodeProduct.findById(voucherPool.id).lean())?.vendor), String(shopA.vendorId), "the pool is the merchant's");
  assert.deepEqual((await admin.listCodePools(scopeA)).map((entry) => entry.id), [voucherPool.id], "a merchant lists only its own pools");
  assert.equal((await admin.listCodePools(scopeB)).length, 0);
  await refused(() => admin.importCodes(voucherPool.id, "X1", {}, scopeB), /Unknown code product/, "another merchant cannot stock it");
  await refused(() => admin.updateCodePool(voucherPool.id, { active: false }, scopeB), /Unknown code product/, "nor change it");
  await refused(() => admin.importCodes(tenPool.id, "X1", {}, scopeA), /Unknown code product/, "nor the platform's");
  assert.equal((await admin.importCodes(voucherPool.id, "M-0001", { batch: tag }, scopeA)).added, 1);
  assert.equal((await admin.listCodes(voucherPool.id, {}, scopeB)).total, 0, "another merchant sees no codes");
  const voucherCode = (await admin.listCodes(voucherPool.id, {}, scopeA)).rows[0];
  await refused(() => admin.revealCode(voucherCode.id, scopeB), /Unknown code/, "nor shows one");
  assert.equal((await admin.revealCode(voucherCode.id, scopeA)).code, "M-0001");
  assert.equal((await admin.voidCodes([list.rows[1].id], "test", scopeA)).length, 0, "a merchant cannot void the platform's codes");
  const merchantNotices = () => mongoose.connection.db!.collection("notifications").find({ userId: { $in: [shopA.userId, String(shopA.userId)] } }).toArray();
  assert.ok((await merchantNotices()).some((notice) => notice.title === "Card codes running low"), "low stock told to the merchant");
  const sellerRow = (await admin.listCodePools()).find((entry) => entry.id === voucherPool.id);
  assert.equal(sellerRow?.seller, `${tag} Shop 1`, "the admin list names the merchant");
  console.log("✓ merchant: own products and pools only (other merchant and admin set-up refused), stocked, low stock told to the merchant");

  const order3 = await paidOrder(bob, [
    { productId: gift._id, variantId: twenty._id, quantity: 1, price: 3, name: `${tag} Gift card` },
    { productId: voucher._id, vendorId: shopA.vendorId, quantity: 2, price: 10, name: `${tag} Shop voucher` },
  ]);
  assert.equal(await esimQueueOrder(order3), 2, "one job per unit of the merchant's line");
  await esimFulfilOrder(order3);
  assert.ok((await merchantNotices()).some((notice) => notice.title === "Card codes sold out: an order is waiting"), "sold out told to the merchant");
  const waitingA = await admin.listWaitingCodeUnits(scopeA);
  assert.equal(waitingA.length, 1, "the merchant sees its waiting unit");
  assert.equal((await admin.listWaitingCodeUnits(scopeB)).length, 0);
  await refused(() => admin.giveUpWaitingUnit(waitingA[0].id, scopeB), /no longer waiting/, "another merchant cannot give it up");
  const gaveUpA = await admin.giveUpWaitingUnit(waitingA[0].id, scopeA);
  assert.equal(gaveUpA.orderNumber.startsWith(tag), true);
  const refundRow = await PaymentTransaction.findOne({ orderId: new ObjectId(order3), type: "refund" }).lean<{ grossAmount?: number; refundAllocation?: Array<{ vendorId: unknown; merchandise: number }> } | null>();
  assert.equal(refundRow?.grossAmount, 10, "the unit's price back to store credit");
  assert.deepEqual(
    refundRow?.refundAllocation?.map((share) => [String(share.vendorId), share.merchandise]),
    [[String(shopA.vendorId), 10]],
    "the refund comes off the merchant alone",
  );
  console.log("✓ merchant: sold out told to the merchant; its waiting unit on a two-seller order refunded 10.00 off that merchant alone");
}

async function cleanup() {
  const db = mongoose.connection.db!;
  const orders = created.orders;
  const byTag = new RegExp(tag);
  await EsimCodeOrder.deleteMany({ order: { $in: orders } });
  await EsimCode.deleteMany({ pool: { $in: created.pools } });
  await EsimCodeProduct.deleteMany({ _id: { $in: created.pools } });
  await Vendor.collection.deleteMany({ _id: { $in: created.vendors } });
  for (const name of ["paymenttransactions", "ledgerentries", "financeoperations"]) {
    await db.collection(name).deleteMany({ $or: [{ orderId: { $in: orders } }, { "metadata.orderId": { $in: orders.map(String) } }, { "source.id": { $in: orders } }] }).catch(() => undefined);
  }
  for (const name of ["storecreditaccounts", "storecredittransactions", "storecredits"]) {
    await db.collection(name).deleteMany({ customerId: { $in: created.users } }).catch(() => undefined);
  }
  await db.collection("audit_logs").deleteMany({ $or: [{ resourceName: byTag }, { resourceId: { $in: orders.map(String) } }] }).catch(() => undefined);
  await db.collection("notifications").deleteMany({
    $or: [{ message: byTag }, { title: byTag }, { userId: { $in: [...created.users, ...created.users.map(String)] } }],
  }).catch(() => undefined);
  const keys = [...orders, ...created.pools].map((id) => new RegExp(String(id)));
  await db.collection("emailjobs").deleteMany({ $or: [{ subject: byTag }, { to: byTag }, { dedupeKey: { $in: keys } }] }).catch(() => undefined);
  await db.collection("emaildeliveries").deleteMany({ $or: [{ subject: byTag }, { to: byTag }, { dedupeKey: { $in: keys } }] }).catch(() => undefined);
  await Order.collection.deleteMany({ _id: { $in: orders } });
  await User.collection.deleteMany({ _id: { $in: created.users } });
  await Product.collection.deleteMany({ _id: { $in: created.products } });
}

async function main() {
  if (process.env.NODE_ENV === "production") throw new Error("Refusing to run against production");
  await connectDB();
  const before = await counts();
  try {
    await run();
  } finally {
    await cleanup().catch((error) => console.error("cleanup failed:", error));
    const after = await counts();
    const changed = [...new Set([...before.keys(), ...after.keys()])]
      .filter((name) => (before.get(name) ?? 0) !== (after.get(name) ?? 0))
      .map((name) => `${name}: ${before.get(name) ?? 0} → ${after.get(name) ?? 0}`);
    console.log(changed.length ? `Collections changed:\n  ${changed.join("\n  ")}` : "Cleanup left every collection as it was.");
  }
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => disconnectDB());
