import "server-only";

import { mongoose } from "@/lib/db";
import { EsimCode, EsimCodeProduct, type IEsimCodeProduct } from "@/models/esim-code.model";
import { shortPools } from "@/lib/esim/codes/parse";

/**
 * Which cart and order lines are card codes, and whether enough codes are
 * left for them. A line belongs to the pool of its own variant, else to the
 * product's pool for all variants (`variantId: null`). Only active pools sell.
 */

type Id = mongoose.Types.ObjectId;
type LineLike = { productId?: unknown; variantId?: unknown; quantity?: number };

const idOf = (value: unknown): string => {
  if (value && typeof value === "object" && "_id" in value) return String((value as { _id: unknown })._id ?? "");
  return value == null ? "" : String(value);
};

export const lineProductId = (line: LineLike) => idOf(line.productId);
export const lineVariantId = (line: LineLike) => idOf(line.variantId);

export type CodePool = Pick<IEsimCodeProduct, "name" | "active" | "instructions" | "lowStockAt"> & {
  _id: Id;
  product: Id;
  variantId: Id | null;
};

/** The pool each line sells from, keyed by line; lines that are not codes are left out. */
export async function poolsForLines<T extends LineLike>(lines: readonly T[], options: { activeOnly?: boolean } = {}): Promise<Map<T, CodePool>> {
  const productIds = [...new Set(lines.map(lineProductId).filter((id) => mongoose.isValidObjectId(id)))];
  const found = new Map<T, CodePool>();
  if (!productIds.length) return found;
  const pools = await EsimCodeProduct.find({
    product: { $in: productIds.map((id) => new mongoose.Types.ObjectId(id)) },
    ...(options.activeOnly === false ? {} : { active: true }),
  })
    .select({ product: 1, variantId: 1, name: 1, active: 1, instructions: 1, lowStockAt: 1 })
    .lean<CodePool[]>();
  if (!pools.length) return found;
  for (const line of lines) {
    const product = lineProductId(line);
    const variant = lineVariantId(line);
    const own = variant ? pools.find((pool) => String(pool.product) === product && pool.variantId && String(pool.variantId) === variant) : undefined;
    const shared = pools.find((pool) => String(pool.product) === product && !pool.variantId);
    const pool = own ?? shared;
    if (pool) found.set(line, pool);
  }
  return found;
}

/** Codes still on sale per pool. */
export async function codesLeft(poolIds: Id[]): Promise<Map<string, number>> {
  if (!poolIds.length) return new Map();
  const rows = await EsimCode.aggregate<{ _id: Id; count: number }>([
    { $match: { pool: { $in: poolIds }, status: "available" } },
    { $group: { _id: "$pool", count: { $sum: 1 } } },
  ]);
  return new Map(rows.map((row) => [String(row._id), row.count]));
}

/**
 * Why these lines cannot be bought now (a sentence for the shopper), or null.
 * Units are summed per pool, so two lines of one product count together.
 */
export async function codeLinesRefusal(lines: readonly LineLike[]): Promise<string | null> {
  const pools = await poolsForLines(lines);
  if (!pools.size) return null;
  const wanted = new Map<string, number>();
  const names = new Map<string, string>();
  for (const [line, pool] of pools) {
    const key = String(pool._id);
    wanted.set(key, (wanted.get(key) ?? 0) + Math.max(1, Number(line.quantity ?? 1)));
    names.set(key, pool.name);
  }
  const left = await codesLeft([...new Set([...pools.values()].map((pool) => pool._id))]);
  const short = shortPools(wanted, left);
  if (!short.length) return null;
  return short
    .map((pool) => {
      const count = left.get(pool) ?? 0;
      return count > 0 ? `Only ${count} left of ${names.get(pool)}: lower the quantity in your cart.` : `${names.get(pool)} is sold out: remove it from your cart.`;
    })
    .join(" ");
}
