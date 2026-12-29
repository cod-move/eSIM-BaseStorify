import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import { mongoose } from "@/lib/db";

/**
 * The cashback service on small in-memory collections: given once, taken back
 * in proportion and never twice, a failed transaction leaves nothing. The same
 * scenario against a real database is scripts/esim-dev-cashback.ts.
 */

type Doc = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const plain = (value: unknown) => (value instanceof mongoose.Types.ObjectId ? String(value) : value instanceof Date ? value.getTime() : (value ?? null));
const at = (doc: Doc, path: string) => path.split(".").reduce<any>((value, key) => value?.[key], doc); // eslint-disable-line @typescript-eslint/no-explicit-any

function matches(doc: Doc, filter: Doc): boolean {
  return Object.entries(filter).every(([key, want]) => {
    if (key === "$or") return (want as Doc[]).some((part) => matches(doc, part));
    const have = plain(at(doc, key)) as never;
    if (want && typeof want === "object" && Object.keys(want).some((name) => name.startsWith("$"))) {
      return Object.entries(want as Doc).every(([operator, value]) => {
        if (operator === "$in") return (value as unknown[]).map(plain).includes(have);
        if (have === null) return false;
        if (operator === "$gt") return have > (plain(value) as never);
        if (operator === "$gte") return have >= (plain(value) as never);
        throw new Error(`operator ${operator}`);
      });
    }
    return have === plain(want);
  });
}

/** A query: awaited, or chained with select / session / lean / limit. */
const query = <T,>(run: () => T) => {
  const start = () => Promise.resolve().then(run);
  const chain: Doc = {
    then: (ok: (value: T) => unknown, no: (error: unknown) => unknown) => start().then(ok, no),
    catch: (no: (error: unknown) => unknown) => start().catch(no),
  };
  for (const name of ["select", "session", "lean", "limit"]) chain[name] = () => chain;
  return chain;
};

class Collection {
  docs: Doc[] = [];
  constructor(private unique: string | null = null, private defaults: Doc = {}) {}
  private copy = (doc: Doc | undefined) => (doc ? structuredCloneIds(doc) : null);
  find = (filter: Doc) => query(() => this.docs.filter((doc) => matches(doc, filter)).map((doc) => this.copy(doc)!));
  findOne = (filter: Doc) => query(() => this.copy(this.docs.find((doc) => matches(doc, filter))));
  findById = (id: unknown) => this.findOne({ _id: id });
  exists = (filter: Doc) => this.findOne(filter);
  distinct = (key: string, filter: Doc) => query(() => this.docs.filter((doc) => matches(doc, filter)).map((doc) => doc[key]));
  private apply(doc: Doc, update: Doc) {
    Object.assign(doc, update.$set ?? {});
    for (const [key, by] of Object.entries(update.$inc ?? {})) doc[key] = Number(((doc[key] ?? 0) + (by as number)).toFixed(6));
  }
  updateOne = (filter: Doc, update: Doc) =>
    query(() => {
      const doc = this.docs.find((entry) => matches(entry, filter));
      if (doc) this.apply(doc, update);
      return { modifiedCount: doc ? 1 : 0 };
    });
  findOneAndUpdate = (filter: Doc, update: Doc) =>
    query(() => {
      const found = this.docs.find((entry) => matches(entry, filter));
      const doc: Doc = found ?? { _id: new mongoose.Types.ObjectId(), ...filter, ...(update.$setOnInsert ?? {}) };
      if (!found) this.docs.push(doc);
      this.apply(doc, update);
      return this.copy(doc);
    });
  create = async (rows: Doc[]) =>
    rows.map((row) => {
      if (this.unique && this.docs.some((doc) => plain(doc[this.unique!]) === plain(row[this.unique!]))) throw Object.assign(new Error("duplicate"), { code: 11000 });
      const doc: Doc = { _id: new mongoose.Types.ObjectId(), createdAt: new Date(), ...this.defaults, ...row };
      this.docs.push(doc);
      return { ...this.copy(doc), toObject: () => this.copy(doc) };
    });
}
/** structuredClone loses ObjectIds' class; they are immutable, so they are kept as they are. */
function structuredCloneIds<T>(value: T): T {
  if (Array.isArray(value)) return value.map(structuredCloneIds) as T;
  if (value && typeof value === "object" && !(value instanceof mongoose.Types.ObjectId) && !(value instanceof Date)) {
    return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, structuredCloneIds(entry)])) as T;
  }
  return value;
}

const db = {
  orders: new Collection(),
  users: new Collection(),
  cashbacks: new Collection("order", { takenMinor: 0, shortMinor: 0, unbooked: true }),
  credits: new Collection("idempotencyKey"),
  accounts: new Collection(),
};
let settings: Doc;
let audits: Doc[];
let ledger: Map<string, Doc>;
let ledgerDown = false;
let notices: Doc[];
let adminNotices: Doc[];
let beforeCommit: (() => void) | null = null;

const stub = (id: string, exports: Doc) => {
  const filename = require.resolve(id);
  require.cache[filename] = { id: filename, filename, loaded: true, exports } as unknown as NodeJS.Module;
};
stub("server-only", {});
stub("../../../../models/index", { Order: db.orders, User: db.users });
const plan = new mongoose.Types.ObjectId();
stub("../../../../models/esim-product-link.model", {
  EsimProductLink: { find: (filter: Doc) => query(() => (filter["variants.variantId"].$in.some((id: unknown) => String(id) === String(plan)) ? [{ variants: [{ variantId: plan }] }] : [])) },
});
stub("../../../../models/esim-cashback.model", { EsimCashback: db.cashbacks });
stub("../../../../models/esim-pricing.model", { getEsimSettings: async () => settings });
stub("../../../../models/store-credit.model", { StoreCreditTransaction: db.credits, StoreCreditAccount: db.accounts });
stub("../../../audit", { audit: async (_context: unknown, entry: Doc) => void audits.push(entry) });
stub("../../../orders/audit-order", { systemActor: () => ({ userRole: "system" }) });
stub("../../../notifications/notifications", {
  createNotification: async (notice: Doc) => void notices.push(notice),
  notifyAdminsPaymentAnomaly: async (notice: Doc) => void adminNotices.push(notice),
});
stub("../../../finance/ledger", {
  postingKey: (...parts: unknown[]) => parts.map(String).join(":"),
  postLedgerEntries: async (rows: Doc[]) => {
    if (ledgerDown) throw new Error("ledger down");
    for (const row of rows) if (!ledger.has(row.key)) ledger.set(row.key, row);
  },
});
stub("../../../finance/transaction", {
  financeSession: () => undefined,
  // All or nothing, one at a time (a real one that conflicts is run again, which comes to the same).
  financeTransaction: (_label: string, work: () => Promise<unknown>) => {
    const run = running.then(() => transaction(work));
    running = run.catch(() => undefined);
    return run;
  },
});
let running: Promise<unknown> = Promise.resolve();
async function transaction(work: () => Promise<unknown>) {
  const before = Object.values(db).map((collection) => structuredCloneIds(collection.docs));
  const auditsBefore = audits.length;
  try {
    const result = await work();
    beforeCommit?.();
    return result;
  } catch (error) {
    Object.values(db).forEach((collection, index) => (collection.docs = before[index]));
    audits.length = auditsBefore;
    throw error;
  }
}
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { giveCashback, takeBackCashback, runCashbackSweep } = require("../cashback") as typeof import("../cashback");

const id = () => new mongoose.Types.ObjectId();
const shopper = id();
const balance = () => Math.round(db.credits.docs.filter((row) => row.type === "issue").reduce((sum, row) => sum + row.remaining, 0) * 100);
const cached = () => Math.round((db.accounts.docs[0]?.balance ?? 0) * 100);
const rows = (type: string) => db.credits.docs.filter((row) => row.type === type && row.source === "wallet_cashback");

function placeOrder(over: Doc = {}): Doc {
  const order: Doc = {
    _id: id(), orderNumber: `ES-${db.orders.docs.length + 1}`, status: "processing", paymentStatus: "paid", channel: "online", currency: "USD", customerId: shopper,
    total: 100, items: [{ variantId: plan, price: 100, quantity: 1 }], storeCredit: { applied: 100, holdKey: "hold", state: "spent" }, createdAt: new Date(), paidAt: new Date(), updatedAt: new Date(), ...over,
  };
  db.orders.docs.push(order);
  return order;
}
/** A refund as Storify records it; to the balance unless said otherwise. */
function refund(order: Doc, amount: number, toBalance = true) {
  order.refundedTotal = (order.refundedTotal ?? 0) + amount;
  order.paymentStatus = order.refundedTotal >= order.total ? "refunded" : "partially_refunded";
  order.updatedAt = new Date();
  if (!toBalance) return;
  order.storeCredit = { ...order.storeCredit, refunded: (order.storeCredit.refunded ?? 0) + amount };
  topUp(amount);
}
const topUp = (amount: number) => db.credits.docs.push({ _id: id(), type: "issue", customerId: shopper, currency: "USD", amount, remaining: amount, source: "goodwill", idempotencyKey: String(id()), createdAt: new Date() });

beforeEach(() => {
  for (const collection of Object.values(db)) collection.docs = [];
  db.users.docs.push({ _id: shopper });
  settings = { cashback: { enabled: true, percentBp: 500, since: new Date(Date.now() - 60_000) } };
  audits = [];
  ledger = new Map();
  ledgerDown = false;
  notices = [];
  adminNotices = [];
  beforeCommit = null;
});

describe("giving", () => {
  it("gives the percentage once, with its own history row, audit and ledger entry", async () => {
    const order = placeOrder();
    assert.equal(await giveCashback(order._id), 500);
    assert.equal(await giveCashback(order._id), 0);
    await runCashbackSweep();
    assert.equal(balance(), 500);
    assert.equal(cached(), 500);
    assert.equal(rows("issue").length, 1);
    assert.equal(String(rows("issue")[0].orderId), String(order._id));
    assert.equal(audits.length, 1);
    assert.deepEqual([...ledger.values()].map((entry) => [entry.debit, entry.credit, entry.amount]), [["promotions", "store_credit_payable", 5]]);
    assert.equal(notices.length, 1);
  });
  it("gives once when asked twice at the same time", async () => {
    const order = placeOrder();
    const given = await Promise.all([giveCashback(order._id), giveCashback(order._id)]);
    assert.deepEqual(given.sort(), [0, 500]);
    assert.equal(balance(), 500);
    assert.equal(notices.length, 1);
  });
  it("on the balance's part of a mixed payment", async () => {
    assert.equal(await giveCashback(placeOrder({ storeCredit: { applied: 33.33, holdKey: "hold", state: "spent" } })._id), 166);
  });
  it("on the eSIMs' part of an order with other goods, taken back in full with a full refund", async () => {
    const order = placeOrder({ items: [{ variantId: plan, price: 40, quantity: 1 }, { variantId: id(), price: 60, quantity: 1 }] });
    assert.equal(await giveCashback(order._id), 200);
    refund(order, 100);
    assert.equal(await takeBackCashback(order._id), 200);
  });
  it("gives nothing where the offer does not reach", async () => {
    const cases: Array<[string, Doc]> = [
      ["paid another way", { storeCredit: undefined }],
      ["a guest", { guestEmail: "a@b.test" }],
      ["not paid", { paymentStatus: "pending" }],
      ["cancelled", { status: "cancelled" }],
      ["credit still held", { storeCredit: { applied: 100, holdKey: "hold", state: "held" } }],
      ["an exchange", { exchangeOf: { returnId: id() }, storeCredit: { applied: 100, state: "spent" } }],
      ["the till", { channel: "pos" }],
      ["another product", { items: [{ variantId: id(), price: 100, quantity: 1 }] }],
      ["a number top-up", { items: [{ variantId: id(), price: 100, quantity: 1, lineAttributes: { numberTopup: { kind: "credit" } } }] }],
      ["a wallet top-up", { items: [{ price: 100, quantity: 1, lineAttributes: { wallet: 10_000 } }] }],
    ];
    for (const [name, over] of cases) assert.equal(await giveCashback(placeOrder(over)._id), 0, name);
    settings.cashback.enabled = false;
    assert.equal(await giveCashback(placeOrder()._id), 0, "switched off");
    settings = {};
    assert.equal(await giveCashback(placeOrder()._id), 0, "never set up");
    assert.equal(db.credits.docs.length, 0);
  });
  it("leaves nothing behind when the transaction fails, and the cron gives it later", async () => {
    const order = placeOrder();
    beforeCommit = () => {
      throw new Error("write conflict");
    };
    await assert.rejects(() => giveCashback(order._id), /write conflict/);
    assert.deepEqual([db.credits.docs.length, db.cashbacks.docs.length, audits.length], [0, 0, 0]);
    beforeCommit = null;
    assert.deepEqual(await runCashbackSweep(), { given: 1, takenBack: 0 });
    assert.equal(balance(), 500);
  });
  it("the cron gives nothing for orders paid before the offer began", async () => {
    placeOrder({ paidAt: new Date(Date.now() - 3_600_000) });
    assert.deepEqual(await runCashbackSweep(), { given: 0, takenBack: 0 });
  });
  it("books what could not be booked at the time", async () => {
    ledgerDown = true;
    const order = placeOrder();
    const log = console.error;
    console.error = () => undefined;
    assert.equal(await giveCashback(order._id), 500);
    console.error = log;
    assert.equal(ledger.size, 0);
    ledgerDown = false;
    await runCashbackSweep();
    await runCashbackSweep();
    assert.equal(ledger.size, 1);
  });
});

describe("taking back", () => {
  it("each partial refund takes its share, asked again it takes nothing more", async () => {
    const order = placeOrder({ total: 33.33, items: [{ variantId: plan, price: 33.33, quantity: 1 }], storeCredit: { applied: 33.33, holdKey: "hold", state: "spent" } });
    assert.equal(await giveCashback(order._id), 166);
    refund(order, 11.11);
    assert.equal(await takeBackCashback(order._id), 55, "22.22 still earns 1.11");
    assert.equal(await takeBackCashback(order._id), 0);
    await runCashbackSweep();
    refund(order, 22.22);
    assert.deepEqual(await Promise.all([takeBackCashback(order._id), takeBackCashback(order._id)]).then((taken) => taken.sort()), [0, 111]);
    assert.equal(await takeBackCashback(order._id, { settle: true }), 0);
    assert.equal(balance(), 3333, "exactly what was paid is back");
    assert.equal(cached(), 3333);
    assert.deepEqual(rows("redeem").map((row) => [row.status, row.amount]), [["spent", 0.55], ["spent", 1.11]]);
    assert.equal([...ledger.values()].filter((entry) => entry.debit === "store_credit_payable").length, 2);
    assert.equal(adminNotices.length, 0);
  });
  it("still takes back after the offer is switched off or changed", async () => {
    const order = placeOrder();
    await giveCashback(order._id);
    settings.cashback = { enabled: false, percentBp: 1000, since: null };
    refund(order, 50);
    assert.deepEqual(await runCashbackSweep(), { given: 0, takenBack: 1 });
    assert.equal(balance(), 5000 + 250);
  });
  it("waits while a refund is being recorded", async () => {
    const order = placeOrder();
    await giveCashback(order._id);
    refund(order, 100);
    order.refundInFlightAt = new Date();
    assert.equal(await takeBackCashback(order._id, { settle: true }), 0);
    order.refundInFlightAt = null;
    assert.equal(await takeBackCashback(order._id), 500);
  });
  it("takes from the cashback itself before the shopper's other credit", async () => {
    const order = placeOrder();
    await giveCashback(order._id);
    topUp(20);
    refund(order, 100, false);
    await takeBackCashback(order._id);
    assert.equal(rows("issue")[0].remaining, 0);
    assert.equal(balance(), 2000);
  });
  it("never goes below nothing: the rest is left to the admins, once", async () => {
    const order = placeOrder();
    await giveCashback(order._id);
    rows("issue")[0].remaining = 1.2; // the shopper spent 3.80 of it
    refund(order, 100, false); // to the card, so nothing came back to the balance
    assert.deepEqual(await runCashbackSweep(), { given: 0, takenBack: 1 });
    assert.equal(balance(), 0);
    assert.equal(db.cashbacks.docs[0].takenMinor, 120);
    assert.equal(db.cashbacks.docs[0].shortMinor, 380);
    topUp(50);
    await runCashbackSweep();
    assert.equal(balance(), 5000, "later money is not taken");
    assert.equal(adminNotices.length, 1);
    assert.match(adminNotices[0].message, /Take 3\.80 USD/);
  });
  it("leaves nothing behind when the transaction fails", async () => {
    const order = placeOrder();
    await giveCashback(order._id);
    refund(order, 100);
    beforeCommit = () => {
      throw new Error("write conflict");
    };
    await assert.rejects(() => takeBackCashback(order._id), /write conflict/);
    assert.equal(balance(), 10_500);
    assert.equal(db.cashbacks.docs[0].takenMinor, 0);
    beforeCommit = null;
    assert.equal(await takeBackCashback(order._id), 500);
  });
});
