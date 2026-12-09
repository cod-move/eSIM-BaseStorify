import "server-only";

import { connectDB, mongoose } from "@/lib/db";
import { Product } from "@/models";
import { EsimCode, EsimCodeOrder, EsimCodeProduct, type EsimCodeStatus } from "@/models/esim-code.model";
import { codeHint, normalizeCode, parseCodes } from "@/lib/esim/codes/parse";
import { decryptCredential, encryptCredential, keyedFingerprint } from "@/lib/esim/secrets";
import { checkLowStock, giveUpCodeJob } from "@/lib/esim/codes/fulfil";
import type { EncryptedSecret } from "@/lib/auth/secret-box";

/**
 * Admin → eSIM → Card codes: which store products are sold as codes, their
 * stock (import, void, show one), and the paid units waiting for a code.
 * Only the platform's own products (`productSource: "admin"`) can be set up:
 * sub-merchants' products are theirs to deliver.
 */

type Id = mongoose.Types.ObjectId;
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
}

export async function listCodePools(): Promise<AdminCodePool[]> {
  await connectDB();
  const pools = await EsimCodeProduct.find().sort({ createdAt: -1 }).lean();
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

/** The platform's products matching a name, slug or SKU, with their variants, to set one up. */
export async function searchCodeProducts(query: string): Promise<CodeProductOption[]> {
  await connectDB();
  const text = query.trim();
  if (text.length < 2) return [];
  const pattern = new RegExp(escapeRegex(text), "i");
  const products = await Product.find({
    productSource: "admin",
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

export async function createCodePool(input: { productId: string; variantId?: string | null; instructions?: string; lowStockAt?: number }) {
  await connectDB();
  if (!mongoose.isValidObjectId(input.productId)) throw new CodeAdminError("Unknown product");
  const product = await Product.findOne({ _id: input.productId, productSource: "admin" })
    .select({ name: 1, "variants._id": 1, "variants.name": 1 })
    .lean<{ _id: Id; name: string; variants?: Array<{ _id: Id; name: string }> } | null>();
  if (!product) throw new CodeAdminError("Unknown product, or a sub-merchant's product");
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
    name: variantName ? `${product.name} · ${variantName}` : product.name,
    instructions: input.instructions ?? "",
    lowStockAt: input.lowStockAt ?? 5,
  });
  return { id: String(pool._id), name: pool.name };
}

export async function updateCodePool(id: string, change: { active?: boolean; instructions?: string; lowStockAt?: number }) {
  await connectDB();
  if (!mongoose.isValidObjectId(id)) throw new CodeAdminError("Unknown code product");
  const before = await EsimCodeProduct.findById(id).lean();
  if (!before) throw new CodeAdminError("Unknown code product");
  const set: Record<string, unknown> = {};
  if (change.active !== undefined) set.active = change.active;
  if (change.instructions !== undefined) set.instructions = change.instructions;
  if (change.lowStockAt !== undefined) set.lowStockAt = change.lowStockAt;
  await EsimCodeProduct.updateOne({ _id: id }, { $set: set });
  const pick = (pool: typeof before) => ({ active: pool.active, instructions: pool.instructions, lowStockAt: pool.lowStockAt });
  return { name: before.name, before: pick(before), after: { ...pick(before), ...set } };
}

/** Removes a set-up whose codes were never sold, with its unsold codes. */
export async function deleteCodePool(id: string) {
  await connectDB();
  if (!mongoose.isValidObjectId(id)) throw new CodeAdminError("Unknown code product");
  const pool = await EsimCodeProduct.findById(id).lean();
  if (!pool) throw new CodeAdminError("Unknown code product");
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
export async function importCodes(id: string, text: string, options: { batch?: string; dryRun?: boolean } = {}): Promise<CodeImportReport & { name: string }> {
  await connectDB();
  if (!mongoose.isValidObjectId(id)) throw new CodeAdminError("Unknown code product");
  const pool = await EsimCodeProduct.findById(id).lean();
  if (!pool) throw new CodeAdminError("Unknown code product");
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

export async function listCodes(poolId: string, filters: { status?: EsimCodeStatus | "all"; search?: string; page?: number }) {
  await connectDB();
  if (!mongoose.isValidObjectId(poolId)) return { rows: [] as AdminCodeRow[], total: 0, page: 1, pages: 1 };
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

/** One code in full, for an admin (the route audits it). */
export async function revealCode(id: string) {
  await connectDB();
  if (!mongoose.isValidObjectId(id)) throw new CodeAdminError("Unknown code");
  const code = await EsimCode.findById(id).select("+secret").lean<{ _id: Id; secret: EncryptedSecret; hint: string; pool: Id; orderNumber: string } | null>();
  if (!code) throw new CodeAdminError("Unknown code");
  return { code: decryptCredential(code.secret), hint: code.hint, pool: String(code.pool), orderNumber: code.orderNumber };
}

/** Takes unsold codes off sale for good; sold ones are left as they are. */
export async function voidCodes(ids: string[], reason: string) {
  await connectDB();
  const valid = ids.filter((id) => mongoose.isValidObjectId(id)).map((id) => new mongoose.Types.ObjectId(id));
  const codes = await EsimCode.find({ _id: { $in: valid }, status: "available", job: null }).select({ hint: 1, pool: 1 }).lean();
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
export async function listWaitingCodeUnits(): Promise<WaitingCodeUnit[]> {
  await connectDB();
  const jobs = await EsimCodeOrder.find({ state: "queued", waitingStock: true }).sort({ createdAt: 1 }).limit(200).lean();
  return jobs.map((job) => ({ id: String(job._id), orderId: String(job.order), orderNumber: job.orderNumber, name: job.name, since: job.createdAt.toISOString() }));
}

/** Gives up on a waiting unit and settles its order (the refund). */
export async function giveUpWaitingUnit(id: string) {
  const job = await giveUpCodeJob(id);
  if (!job) throw new CodeAdminError("That unit is no longer waiting");
  const { settleOrderDelivery } = await import("@/lib/esim/fulfillment/delivery");
  const outcome = await settleOrderDelivery(job.order);
  return { ...job, outcome };
}
