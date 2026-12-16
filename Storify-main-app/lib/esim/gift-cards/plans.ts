import "server-only";

import { mongoose } from "@/lib/db";
import { PRODUCT_STATUS } from "@/config/app.config";
import { Product } from "@/models";
import { EsimProductLink } from "@/models/esim-product-link.model";
import { listDestinations } from "@/lib/esim/storefront/catalog";
import { localizeDestinations } from "@/lib/esim/storefront/destination-names";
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

/** A search reduced to compare it: no accents or case. */
const fold = (text: string) =>
  text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();

const countryNames = new Map<string, Map<string, string>>();
/** Country names by code in `locale`, worked out once per language. */
function countryNameOf(locale: string, code: string): string {
  let names = countryNames.get(locale);
  if (!names) countryNames.set(locale, (names = new Map()));
  let name = names.get(code);
  if (name === undefined) {
    try {
      name = new Intl.DisplayNames([locale], { type: "region" }).of(code) ?? "";
    } catch {
      name = "";
    }
    names.set(code, name);
  }
  return name;
}

/**
 * Destinations matching the words typed, with their plans, for the "choose a
 * plan" box. Searched in the cached storefront catalogue (no database scan),
 * by the destination's name in `locale` and in English and by the names of
 * the countries it covers in both: "日本", "Japon" and "Japan" all find
 * Japan. A destination named after the words comes before one that only
 * covers such a country (a region or the world).
 */
export async function searchGiftPlans(query: string, { limit = 12, locale = "en" }: { limit?: number; locale?: string } = {}): Promise<GiftPlanOption[]> {
  const words = fold(query.trim()).split(/\s+/).filter(Boolean).slice(0, 5);
  if (!words.length) return [];
  const language = languageOf(locale);
  const destinations = await localizeDestinations(await listDestinations(), language);
  const scored = destinations
    .map((destination) => {
      const names = fold(`${destination.name} ${destination.englishName}`);
      const countries = destination.countries
        .map((country) =>
          fold(`${country.name} ${countryNameOf(language, country.code)} ${country.code.length === 2 ? countryNameOf("en", country.code) : ""}`),
        )
        .join(" | ");
      if (!words.every((word) => names.includes(word) || countries.includes(word))) return null;
      const byName = words.every((word) => names.includes(word));
      const exact = [destination.name, destination.englishName].some((name) => fold(name) === words.join(" "));
      // Named after the words first (exactly, then in part), a single country before a region, fewer countries first.
      const rank = (exact ? 0 : byName ? 1 : 2) * 10 + (destination.scope === "local" ? 0 : destination.scope === "global" ? 2 : 1);
      return { destination, rank };
    })
    .filter((entry): entry is NonNullable<typeof entry> => entry !== null)
    .sort(
      (a, b) =>
        a.rank - b.rank || a.destination.countries.length - b.destination.countries.length || a.destination.name.localeCompare(b.destination.name, language),
    )
    .slice(0, limit)
    .map((entry) => entry.destination);
  return withPlans(scored);
}

const languageOf = (locale: string) => (/^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/.test(locale) ? locale : "en");

/** One destination the "choose a plan" dialog lists; the browser filters them itself. */
export interface GiftDestination {
  slug: string;
  name: string;
  /** The supplier's English name, when the shown one differs: searched too. */
  englishName?: string;
  emoji: string | null;
  scope: string;
  /** Names of the countries covered, in `locale` and in English, for search. */
  countries: string[];
}

/**
 * Every destination, named in `locale`, for the dialog's list: read from
 * the cached storefront catalogue, so it costs no database query. Plans are
 * asked for one destination at a time (`giftDestinationPlans`).
 */
export async function giftDestinations(locale: string): Promise<GiftDestination[]> {
  const language = languageOf(locale);
  const destinations = await localizeDestinations(await listDestinations(), language);
  return destinations
    .map((destination) => ({
      slug: destination.slug,
      name: destination.name,
      ...(destination.englishName !== destination.name ? { englishName: destination.englishName } : {}),
      emoji: destination.emoji,
      scope: destination.scope,
      countries: [
        ...new Set(
          destination.countries
            .flatMap((country) => [country.name, countryNameOf(language, country.code), country.code.length === 2 ? countryNameOf("en", country.code) : ""])
            .filter(Boolean),
        ),
      ],
    }))
    .sort((a, b) => a.name.localeCompare(b.name, language));
}

/** One destination's plans that a card can hold; null when there is no such destination. */
export async function giftDestinationPlans(slug: string, locale: string): Promise<GiftPlanOption | null> {
  const language = languageOf(locale);
  const destination = (await listDestinations()).find((entry) => entry.slug === slug);
  if (!destination) return null;
  const [named] = await localizeDestinations([destination], language);
  return (await withPlans([named]))[0] ?? { productId: destination.productId, title: named.name, image: destination.image, variants: [] };
}

/** The destinations with the plans of each a card can hold (on sale, no identity check); those left with none dropped. */
async function withPlans(destinations: Array<{ productId: string; name: string; image: string | null }>): Promise<GiftPlanOption[]> {
  if (!destinations.length) return [];
  const links = await EsimProductLink.find({ product: { $in: destinations.map((destination) => new mongoose.Types.ObjectId(destination.productId)) } })
    .select({ product: 1, variants: 1 })
    .lean();
  const linkOf = new Map(links.map((link) => [String(link.product), link]));
  const variantIds = links.flatMap((link) => link.variants.map((variant) => String(variant.variantId)));
  const [gone, kyc] = await Promise.all([unsellableVariants(variantIds), variantsNeedingKyc(variantIds)]);
  return destinations
    .map((destination) => {
      const link = linkOf.get(destination.productId);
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
      return { productId: destination.productId, title: destination.name, image: destination.image, variants };
    })
    .filter((product) => product.variants.length > 0);
}
