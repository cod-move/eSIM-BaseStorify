import "server-only";

import { mongoose } from "@/lib/db";
import { PRODUCT_STATUS } from "@/config/app.config";
import { Product } from "@/models";
import { EsimProductLink } from "@/models/esim-product-link.model";
import { escapeRegExp } from "@/lib/strings";
import { linePriceMinor, lineVariantName } from "@/lib/esim/cart/line-attributes";
import { unsellableVariants } from "@/lib/esim/cart/plan-check";
import { variantsNeedingKyc } from "@/lib/esim/kyc/service";
import type { PerDayPricing } from "@/lib/esim/catalog/variants";

/**
 * The eSIM plans a gift card can hold: any published eSIM variant of an
 * active product that a supplier still sells and that needs no identity
 * check (the redeemer never went through one). A day-priced plan is given
 * for a number of days within its range.
 */

export interface GiftPlan {
  productId: string;
  variantId: string;
  title: string;
  /** The variant's name with the days chosen. */
  variantName: string;
  days: number | null;
  priceMinor: number;
}

type ProductRow = { _id: mongoose.Types.ObjectId; title?: string; name?: string; slug?: string; images?: string[] };

const titleOf = (product: ProductRow) => product.title || product.name || "eSIM";

/** The plan a card would hold, priced now; or why it cannot be given. */
export async function giftPlanOf(variantId: string, days?: number | null): Promise<GiftPlan | string> {
  if (!mongoose.isValidObjectId(variantId)) return "Choose a plan";
  const link = await EsimProductLink.findOne({ "variants.variantId": new mongoose.Types.ObjectId(variantId) })
    .select({ product: 1, variants: 1 })
    .lean();
  const variant = link?.variants.find((entry) => String(entry.variantId) === variantId);
  if (!link || !variant) return "This plan is not on sale";
  const product = await Product.findOne({ _id: link.product, status: PRODUCT_STATUS.ACTIVE }).select({ title: 1, name: 1 }).lean<ProductRow | null>();
  if (!product) return "This plan is not on sale";
  if ((await unsellableVariants([variantId])).size) return "This plan is no longer available";
  if ((await variantsNeedingKyc([variantId])).size) return "Plans that need identity verification cannot be given as a gift card";
  const perDay = (variant.perDay ?? null) as PerDayPricing | null;
  if (!perDay) {
    if (days) return "This plan takes no number of days";
    return { productId: String(link.product), variantId, title: titleOf(product), variantName: variant.name, days: null, priceMinor: variant.priceMinor };
  }
  const chosen = days ?? perDay.defaultDays;
  if (chosen < perDay.minDays || chosen > perDay.maxDays) return `Choose between ${perDay.minDays} and ${perDay.maxDays} days`;
  return {
    productId: String(link.product),
    variantId,
    title: titleOf(product),
    variantName: lineVariantName(variant.name, chosen),
    days: chosen,
    priceMinor: linePriceMinor(perDay, chosen),
  };
}

export interface GiftPlanOption {
  productId: string;
  title: string;
  image: string | null;
  variants: Array<{
    variantId: string;
    name: string;
    priceMinor: number;
    perDay: { priceMinor: number; minDays: number; maxDays: number; defaultDays: number; discounts?: PerDayPricing["discounts"] } | null;
  }>;
}

/** Products whose title has the words typed, with their variants, for the "choose a plan" box. */
export async function searchGiftPlans(query: string, limit = 12): Promise<GiftPlanOption[]> {
  const words = query.trim().split(/\s+/).filter(Boolean).slice(0, 5);
  if (!words.length) return [];
  const products = await Product.find({
    productType: "esim",
    status: PRODUCT_STATUS.ACTIVE,
    $and: words.map((word) => ({ $or: [{ title: { $regex: escapeRegExp(word), $options: "i" } }, { name: { $regex: escapeRegExp(word), $options: "i" } }] })),
  })
    .select({ title: 1, name: 1, images: 1 })
    .sort({ title: 1 })
    .limit(limit)
    .lean<ProductRow[]>();
  if (!products.length) return [];
  const links = await EsimProductLink.find({ product: { $in: products.map((product) => product._id) } })
    .select({ product: 1, variants: 1 })
    .lean();
  const linkOf = new Map(links.map((link) => [String(link.product), link]));
  const variantIds = links.flatMap((link) => link.variants.map((variant) => String(variant.variantId)));
  const [gone, kyc] = await Promise.all([unsellableVariants(variantIds), variantsNeedingKyc(variantIds)]);
  return products
    .map((product) => {
      const link = linkOf.get(String(product._id));
      const variants = (link?.variants ?? [])
        .filter((variant) => !gone.has(String(variant.variantId)) && !kyc.has(String(variant.variantId)))
        .map((variant) => ({
          variantId: String(variant.variantId),
          name: variant.name,
          priceMinor: variant.priceMinor,
          perDay: variant.perDay
            ? {
                priceMinor: variant.perDay.priceMinor,
                minDays: variant.perDay.minDays,
                maxDays: variant.perDay.maxDays,
                defaultDays: variant.perDay.defaultDays,
                ...(variant.perDay.discounts ? { discounts: variant.perDay.discounts } : {}),
              }
            : null,
        }));
      return { productId: String(product._id), title: titleOf(product), image: product.images?.[0] ?? null, variants };
    })
    .filter((product) => product.variants.length > 0);
}
