import "server-only";

import { mongoose } from "@/lib/db";
import { EsimCode, EsimCodeOrder, EsimCodeProduct } from "@/models/esim-code.model";
import { decryptCredential } from "@/lib/esim/secrets";
import type { EncryptedSecret } from "@/lib/auth/secret-box";

/**
 * The shopper's card codes: listed with only their last characters, shown in
 * full one at a time on request — each showing is counted on the code
 * (`firstViewedAt`, `views`), which settles "I never got it" disputes.
 */

export interface ShopperCode {
  /** The order unit (`EsimCodeOrder`), used to show the code. */
  id: string;
  orderId: string;
  orderNumber: string;
  name: string;
  hint: string;
  instructions: string;
  soldAt: string | null;
}

/** The shopper's handed-out codes, newest first (at most `limit`), optionally of one order. */
export async function listShopperCodes(userId: string, options: { orderId?: string; limit?: number } = {}): Promise<ShopperCode[]> {
  if (!mongoose.isValidObjectId(userId)) return [];
  const filter: Record<string, unknown> = { customer: new mongoose.Types.ObjectId(userId), state: "fulfilled" };
  if (options.orderId) {
    if (!mongoose.isValidObjectId(options.orderId)) return [];
    filter.order = new mongoose.Types.ObjectId(options.orderId);
  }
  const jobs = await EsimCodeOrder.find(filter)
    .sort(options.orderId ? { lineIndex: 1, unit: 1 } : { fulfilledAt: -1 })
    .limit(Math.min(options.limit ?? 200, 500))
    .select({ order: 1, orderNumber: 1, name: 1, code: 1, pool: 1, fulfilledAt: 1 })
    .lean();
  if (!jobs.length) return [];
  const [codes, pools] = await Promise.all([
    EsimCode.find({ _id: { $in: jobs.map((job) => job.code).filter(Boolean) } }).select({ hint: 1, soldAt: 1 }).lean(),
    EsimCodeProduct.find({ _id: { $in: jobs.map((job) => job.pool).filter(Boolean) } }).select({ instructions: 1 }).lean(),
  ]);
  const codeOf = new Map(codes.map((code) => [String(code._id), code]));
  const instructionsOf = new Map(pools.map((pool) => [String(pool._id), pool.instructions]));
  return jobs.map((job) => {
    const code = job.code ? codeOf.get(String(job.code)) : undefined;
    return {
      id: String(job._id),
      orderId: String(job.order),
      orderNumber: job.orderNumber,
      name: job.name,
      hint: code?.hint ?? "",
      instructions: instructionsOf.get(String(job.pool)) ?? "",
      soldAt: (code?.soldAt ?? job.fulfilledAt)?.toISOString() ?? null,
    };
  });
}

/** One code in full, for its buyer only; null when it is not theirs or not handed out. Counts the showing. */
export async function revealShopperCode(userId: string, unitId: string): Promise<string | null> {
  if (!mongoose.isValidObjectId(userId) || !mongoose.isValidObjectId(unitId)) return null;
  const job = await EsimCodeOrder.findOne({ _id: unitId, customer: new mongoose.Types.ObjectId(userId), state: "fulfilled" }).select({ code: 1 }).lean();
  if (!job?.code) return null;
  const now = new Date();
  const code = await EsimCode.findOneAndUpdate(
    { _id: job.code, job: job._id, status: "sold" },
    [{ $set: { views: { $add: [{ $ifNull: ["$views", 0] }, 1] }, firstViewedAt: { $ifNull: ["$firstViewedAt", now] } } }],
    { projection: { secret: 1 }, returnDocument: "after" },
  ).lean<{ secret: EncryptedSecret } | null>();
  return code?.secret ? decryptCredential(code.secret) : null;
}
