import "server-only";

import { connectDB, mongoose } from "@/lib/db";
import { Product, Vendor } from "@/models";
import { EsimCode, EsimCodeOrder, EsimCodeProduct, type EsimCodeStatus } from "@/models/esim-code.model";
import { codeHint, normalizeCode, parseCodes } from "@/lib/esim/codes/parse";
import { decryptCredential, encryptCredential, keyedFingerprint } from "@/lib/esim/secrets";
import { checkLowStock, giveUpCodeJob } from "@/lib/esim/codes/fulfil";
import type { EncryptedSecret } from "@/lib/auth/secret-box";

/**
 * Card codes: which store products are sold as codes, their stock (import,
 * void, show one), and the paid units waiting for a code.
 *
 * Two places manage them, told apart by `CodeScope`:
 * - Admin → eSIM → Card codes sets up the platform's own products
 *   (`productSource: "admin"`) and sees every pool, merchants' included, to
 *   switch one off, void codes or give up on a waiting unit.
 * - A sub-merchant's Card codes page (/vendor/esim/codes) sets up and stocks
 *   only its own products; every pool, code and waiting unit it names is
 *   checked to be its own, and anything else reads as unknown.
 */

type Id = mongoose.Types.ObjectId;

export type CodeScope = { kind: "admin" } | { kind: "vendor"; vendor: Id };
export const ADMIN_SCOPE: CodeScope = { kind: "admin" };
const poolFilter = (scope: CodeScope) => (scope.kind === "vendor" ? { vendor: scope.vendor } : {});
const PAGE_SIZE = 50;

const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const fingerprintOf = (poolId: string, code: string) => keyedFingerprint(`esim-code:${poolId}:${normalizeCode(code)}`);

export interface AdminCodePool {
  id: string;
  productId: string;
  variantId: string | null;
  name: string;
  active: boolean;
  instructions: string;
  lowStockAt: number;
  available: number;
  sold: number;
  void: number;
  waiting: number;
  /** The product ships something: the order is not closed as delivered by the codes alone. */
  physical: boolean;
  productMissing: boolean;
  /** The sub-merchant selling it; null for the platform's own. */
  seller: string | null;
}

export async function listCodePools(scope: CodeScope = ADMIN_SCOPE): Promise<AdminCodePool[]> {
  await connectDB();
  const pools = await EsimCodeProduct.find(poolFilter(scope)).sort({ createdAt: -1 }).lean();
  if (!pools.length) return [];
  const ids = pools.map((pool) => pool._id as Id);
  const [counts, waiting, products] = await Promise.all([
    EsimCode.aggregate<{ _id: { pool: Id; status: EsimCodeStatus }; count: number }>([
      { $match: { pool: { $in: ids } } },
      { $group: { _id: { pool: "$pool", status: "$status" }, count: { $sum: 1 } } },
    ]),
    EsimCodeOrder.aggregate<{ _id: Id; count: number }>([
      { $match: { pool: { $in: ids }, state: "queued", waitingStock: true } },
      { $group: { _id: "$pool", count: { $sum: 1 } } },
    ]),
    Product.find({ _id: { $in: pools.map((pool) => pool.product) } }).select({ shipping: 1 }).lean<Array<{ _id: Id; shipping?: { isPhysicalProduct?: boolean } }>>(),
  ]);
  const vendorIds = [...new Set(pools.filter((pool) => pool.vendor).map((pool) => String(pool.vendor)))];
  const sellers = new Map(
    (vendorIds.length ? await Vendor.find({ _id: { $in: vendorIds } }).select({ storeName: 1 }).lean<Array<{ _id: Id; storeName?: string }>>() : []).map((vendor) => [String(vendor._id), vendor.storeName || String(vendor._id)]),
  );
  const count = (pool: unknown, status: EsimCodeStatus) => counts.find((row) => String(row._id.pool) === String(pool) && row._id.status === status)?.count ?? 0;
  const productOf = new Map(products.map((product) => [String(product._id), product]));
  return pools.map((pool) => {
    const product = productOf.get(String(pool.product));
    return {
      id: String(pool._id),
      productId: String(pool.product),
      variantId: pool.variantId ? String(pool.variantId) : null,
      name: pool.name,
      active: pool.active,
      instructions: pool.instructions,
      lowStockAt: pool.lowStockAt,
      available: count(pool._id, "available"),
      sold: count(pool._id, "sold"),
      void: count(pool._id, "void"),
      waiting: waiting.find((row) => String(row._id) === String(pool._id))?.count ?? 0,
      physical: product ? product.shipping?.isPhysicalProduct !== false : false,
      productMissing: !product,
      seller: pool.vendor ? sellers.get(String(pool.vendor)) ?? String(pool.vendor) : null,
    };
  });
}

export interface CodeProductOption {
  id: string;
  name: string;
  status: string;
  physical: boolean;
  variants: Array<{ id: string; name: string }>;
}

/** Products matching a name, slug or SKU, with their variants, to set one up: the platform's own, or the merchant's own. */
export async function searchCodeProducts(query: string, scope: CodeScope = ADMIN_SCOPE): Promise<CodeProductOption[]> {
  await connectDB();
  const text = query.trim();
  if (text.length < 2) return [];
  const pattern = new RegExp(escapeRegex(text), "i");
  const products = await Product.find({
    ...productFilter(scope),
    $or: [{ name: pattern }, { slug: pattern }, { sku: pattern }, ...(mongoose.isValidObjectId(text) ? [{ _id: new mongoose.Types.ObjectId(text) }] : [])],
  })
    .select({ name: 1, status: 1, shipping: 1, "variants._id": 1, "variants.name": 1 })
    .sort({ updatedAt: -1 })
    .limit(20)
    .lean<Array<{ _id: Id; name: string; status?: string; shipping?: { isPhysicalProduct?: boolean }; variants?: Array<{ _id: Id; name: string }> }>>();
  return products.map((product) => ({
    id: String(product._id),
    name: product.name,
    status: product.status ?? "",
    physical: product.shipping?.isPhysicalProduct !== false,
    variants: (product.variants ?? []).map((variant) => ({ id: String(variant._id), name: variant.name })),
  }));
}

export class CodeAdminError extends Error {}

/** The products a scope may set up: the platform's own for the admins, its own for a merchant. */
function productFilter(scope: CodeScope): Record<string, unknown> {
  // A merchant's own products are the ones its product list shows (`vendorId`).
  return scope.kind === "vendor" ? { vendorId: scope.vendor } : { productSource: "admin" };
}

/** A pool this scope may manage, else "unknown" (a merchant never learns another's pool exists). */
async function poolInScope(id: string, scope: CodeScope) {
  if (!mongoose.isValidObjectId(id)) throw new CodeAdminError("Unknown code product");
  const pool = await EsimCodeProduct.findOne({ _id: id, ...poolFilter(scope) }).lean();
  if (!pool) throw new CodeAdminError("Unknown code product");
  return pool;
}

/** The pools of this scope, for filters on codes and waiting units; undefined = every pool (admins). */
async function scopePoolIds(scope: CodeScope): Promise<Id[] | undefined> {
  if (scope.kind === "admin") return undefined;
  return (await EsimCodeProduct.find({ vendor: scope.vendor }).select({ _id: 1 }).lean()).map((pool) => pool._id as Id);
}

export async function createCodePool(input: { productId: string; variantId?: string | null; instructions?: string; lowStockAt?: number }, scope: CodeScope = ADMIN_SCOPE) {
  await connectDB();
  if (!mongoose.isValidObjectId(input.productId)) throw new CodeAdminError("Unknown product");
  const product = await Product.findOne({ _id: input.productId, ...productFilter(scope) })
    .select({ name: 1, "variants._id": 1, "variants.name": 1 })
    .lean<{ _id: Id; name: string; variants?: Array<{ _id: Id; name: string }> } | null>();
  if (!product) throw new CodeAdminError(scope.kind === "vendor" ? "Unknown product" : "Unknown product, or a sub-merchant's product: the merchant sets it up on its own Card codes page");
  let variantName: string | null = null;
  if (input.variantId) {
    const variant = product.variants?.find((entry) => String(entry._id) === input.variantId);
    if (!variant) throw new CodeAdminError("That variant is not on the product");
    variantName = variant.name;
  }
  const exists = await EsimCodeProduct.exists({ product: product._id, variantId: input.variantId ? new mongoose.Types.ObjectId(input.variantId) : null });
  if (exists) throw new CodeAdminError("That product (or variant) is already sold as codes");
  const pool = await EsimCodeProduct.create({
    product: product._id,
    variantId: input.variantId ? new mongoose.Types.ObjectId(input.variantId) : null,
    vendor: scope.kind === "vendor" ? scope.vendor : null,
    name: variantName ? `${product.name} · ${variantName}` : product.name,
    instructions: input.instructions ?? "",
    lowStockAt: input.lowStockAt ?? 5,
  });
  return { id: String(pool._id), name: pool.name };
}

export async function updateCodePool(id: string, change: { active?: boolean; instructions?: string; lowStockAt?: number }, scope: CodeScope = ADMIN_SCOPE) {
  await connectDB();
  const before = await poolInScope(id, scope);
  const set: Record<string, unknown> = {};
  if (change.active !== undefined) set.active = change.active;
  if (change.instructions !== undefined) set.instructions = change.instructions;
  if (change.lowStockAt !== undefined) set.lowStockAt = change.lowStockAt;
  await EsimCodeProduct.updateOne({ _id: id }, { $set: set });
  const pick = (pool: typeof before) => ({ active: pool.active, instructions: pool.instructions, lowStockAt: pool.lowStockAt });
  return { name: before.name, before: pick(before), after: { ...pick(before), ...set } };
}

/** Removes a set-up whose codes were never sold, with its unsold codes. */
export async function deleteCodePool(id: string, scope: CodeScope = ADMIN_SCOPE) {
  await connectDB();
  const pool = await poolInScope(id, scope);
  if ((await EsimCode.exists({ pool: pool._id, status: "sold" })) || (await EsimCodeOrder.exists({ pool: pool._id }))) {
    throw new CodeAdminError("Codes of this product were sold: switch it off instead");
  }
  const removed = await EsimCode.deleteMany({ pool: pool._id });
  await EsimCodeProduct.deleteOne({ _id: pool._id });
  return { name: pool.name, codes: removed.deletedCount };
}

export interface CodeImportReport {
  added: number;
  /** Already in this product's stock (sold, void or on sale). */
  existing: number;
  repeated: number[];
  tooLong: number[];
  total: number;
}

/** Adds pasted codes to a product's stock (or only checks them: `dryRun`). Codes already there are skipped. */
export async function importCodes(id: string, text: string, options: { batch?: string; dryRun?: boolean } = {}, scope: CodeScope = ADMIN_SCOPE): Promise<CodeImportReport & { name: string }> {
  await connectDB();
  const pool = await poolInScope(id, scope);
  const parsed = parseCodes(text);
  const rows = parsed.codes.map((code) => ({ code, fingerprint: fingerprintOf(id, code) }));
  const known = new Set(
    (await EsimCode.find({ pool: pool._id, fingerprint: { $in: rows.map((row) => row.fingerprint) } }).select({ fingerprint: 1 }).lean()).map((row) => row.fingerprint),
  );
  const fresh = rows.filter((row) => !known.has(row.fingerprint));
  const report = { name: pool.name, added: 0, existing: rows.length - fresh.length, repeated: parsed.repeated, tooLong: parsed.tooLong, total: parsed.codes.length };
  if (options.dryRun || !fresh.length) return { ...report, added: options.dryRun ? fresh.length : 0 };
  const batch = options.batch?.trim() || new Date().toISOString().slice(0, 10);
  try {
    const inserted = await EsimCode.insertMany(
      fresh.map((row) => ({ pool: pool._id, secret: encryptCredential(row.code), fingerprint: row.fingerprint, hint: codeHint(row.code), batch })),
      { ordered: false },
    );
    report.added = inserted.length;
  } catch (error) {
    // Another import of the same codes at the same moment: those rows are skipped by the unique index.
    const result = (error as { insertedDocs?: unknown[]; code?: number; writeErrors?: unknown[] });
    if (!Array.isArray(result.writeErrors) && result.code !== 11000) throw error;
    report.added = result.insertedDocs?.length ?? 0;
    report.existing += fresh.length - report.added;
  }
  await checkLowStock([pool._id as Id]).catch(console.error);
  return report;
}

export interface AdminCodeRow {
  id: string;
  hint: string;
  batch: string;
  status: EsimCodeStatus;
  orderId: string | null;
  orderNumber: string;
  soldAt: string | null;
  firstViewedAt: string | null;
  views: number;
  voidReason: string;
  createdAt: string;
}

export async function listCodes(poolId: string, filters: { status?: EsimCodeStatus | "all"; search?: string; page?: number }, scope: CodeScope = ADMIN_SCOPE) {
  await connectDB();
  if (!mongoose.isValidObjectId(poolId) || !(await EsimCodeProduct.exists({ _id: poolId, ...poolFilter(scope) }))) return { rows: [] as AdminCodeRow[], total: 0, page: 1, pages: 1 };
  const filter: Record<string, unknown> = { pool: new mongoose.Types.ObjectId(poolId) };
  if (filters.status && filters.status !== "all") filter.status = filters.status;
  const search = filters.search?.trim();
  if (search) {
    const pattern = new RegExp(escapeRegex(search), "i");
    filter.$or = [{ orderNumber: pattern }, { batch: pattern }, { hint: pattern }];
  }
  const page = Math.max(1, filters.page ?? 1);
  const [total, codes] = await Promise.all([
    EsimCode.countDocuments(filter),
    EsimCode.find(filter).sort({ createdAt: -1 }).skip((page - 1) * PAGE_SIZE).limit(PAGE_SIZE).lean(),
  ]);
  const rows: AdminCodeRow[] = codes.map((code) => ({
    id: String(code._id),
    hint: code.hint,
    batch: code.batch,
    status: code.status,
    orderId: code.order ? String(code.order) : null,
    orderNumber: code.orderNumber,
    soldAt: code.soldAt?.toISOString() ?? null,
    firstViewedAt: code.firstViewedAt?.toISOString() ?? null,
    views: code.views ?? 0,
    voidReason: code.voidReason,
    createdAt: code.createdAt.toISOString(),
  }));
  return { rows, total, page, pages: Math.max(1, Math.ceil(total / PAGE_SIZE)) };
}

/** One code in full, for an admin or the merchant selling it (the route audits it). */
export async function revealCode(id: string, scope: CodeScope = ADMIN_SCOPE) {
  await connectDB();
  if (!mongoose.isValidObjectId(id)) throw new CodeAdminError("Unknown code");
  const pools = await scopePoolIds(scope);
  const code = await EsimCode.findOne({ _id: id, ...(pools ? { pool: { $in: pools } } : {}) })
    .select("+secret")
    .lean<{ _id: Id; secret: EncryptedSecret; hint: string; pool: Id; orderNumber: string } | null>();
  if (!code) throw new CodeAdminError("Unknown code");
  return { code: decryptCredential(code.secret), hint: code.hint, pool: String(code.pool), orderNumber: code.orderNumber };
}

/** Takes unsold codes off sale for good; sold ones are left as they are. */
export async function voidCodes(ids: string[], reason: string, scope: CodeScope = ADMIN_SCOPE) {
  await connectDB();
  const valid = ids.filter((id) => mongoose.isValidObjectId(id)).map((id) => new mongoose.Types.ObjectId(id));
  const pools = await scopePoolIds(scope);
  const codes = await EsimCode.find({ _id: { $in: valid }, status: "available", job: null, ...(pools ? { pool: { $in: pools } } : {}) }).select({ hint: 1, pool: 1 }).lean();
  if (!codes.length) return [];
  await EsimCode.updateMany({ _id: { $in: codes.map((code) => code._id) }, status: "available", job: null }, { $set: { status: "void", voidedAt: new Date(), voidReason: reason } });
  await checkLowStock([...new Set(codes.map((code) => String(code.pool)))].map((id) => new mongoose.Types.ObjectId(id))).catch(console.error);
  return codes.map((code) => ({ id: String(code._id), hint: code.hint }));
}

export interface WaitingCodeUnit {
  id: string;
  orderId: string;
  orderNumber: string;
  name: string;
  since: string;
}

/** Paid units with no code yet (sold out when paid), oldest first. */
export async function listWaitingCodeUnits(scope: CodeScope = ADMIN_SCOPE): Promise<WaitingCodeUnit[]> {
  await connectDB();
  const pools = await scopePoolIds(scope);
  const jobs = await EsimCodeOrder.find({ state: "queued", waitingStock: true, ...(pools ? { pool: { $in: pools } } : {}) }).sort({ createdAt: 1 }).limit(200).lean();
  return jobs.map((job) => ({ id: String(job._id), orderId: String(job.order), orderNumber: job.orderNumber, name: job.name, since: job.createdAt.toISOString() }));
}

/** Gives up on a waiting unit and settles its order (the refund; a merchant's unit comes off what the merchant is owed). */
export async function giveUpWaitingUnit(id: string, scope: CodeScope = ADMIN_SCOPE) {
  await connectDB();
  const pools = await scopePoolIds(scope);
  if (pools && !(mongoose.isValidObjectId(id) && (await EsimCodeOrder.exists({ _id: id, pool: { $in: pools } })))) throw new CodeAdminError("That unit is no longer waiting");
  const job = await giveUpCodeJob(id);
  if (!job) throw new CodeAdminError("That unit is no longer waiting");
  const { settleOrderDelivery } = await import("@/lib/esim/fulfillment/delivery");
  const outcome = await settleOrderDelivery(job.order);
  return { ...job, outcome };
}
