import QRCode from "qrcode";
import type { EsimDestination, EsimDestinationDetail, EsimDetail, EsimSummary, EsimUsage, EsimUsagePackage } from "@/contracts/mobile/shop/v1/esim";
import { toMoney } from "@/lib/api-core/shop/money";
import type { Destination, DestinationDetail } from "@/lib/esim/storefront/catalog";
import { formatBytes, remainingPercent } from "@/lib/esim/account/display";
import type { EsimView } from "@/lib/esim/account/esims";
import { installLinks } from "@/lib/esim/fulfillment/install-links";
import { activationDateBounds } from "@/lib/esim/cart/line-attributes";
import { discountTiers } from "@/lib/esim/pricing/day-discount";
import { planFacets, type PlanFilterView } from "./plan-filters";

/** The website's eSIM view (lib/esim/account/esims.ts) in the mobile contract's shape (APP-03/04). */

const iso = (date: Date | null | undefined) => (date ? new Date(date).toISOString() : undefined);
const amount = (bytes: number) => ({ bytes, formatted: formatBytes(bytes) });

function usageOf(view: EsimView): EsimUsage | undefined {
  const usage = view.usage;
  if (!usage) return undefined;
  const unlimited = view.dataType === "unlimited" || !(usage.totalBytes > 0);
  const percent = unlimited ? null : remainingPercent(usage.totalBytes, usage.remainingBytes);
  return {
    unlimited,
    total: amount(usage.totalBytes),
    used: amount(usage.usedBytes),
    remaining: amount(usage.remainingBytes),
    ...(percent === null ? {} : { remainingPercent: percent }),
    ...(usage.syncedAt ? { syncedAt: iso(usage.syncedAt) } : {}),
    stale: Boolean(usage.stale),
    ...((usage.packages?.length ?? 0) > 1 ? { packages: usage.packages!.map(packageOf) } : {}),
  };
}

function packageOf(pkg: NonNullable<NonNullable<EsimView["usage"]>["packages"]>[number]): EsimUsagePackage {
  const total = pkg.totalBytes && pkg.totalBytes > 0 ? pkg.totalBytes : null;
  const left = total === null ? null : Math.max(total - pkg.usedBytes, 0);
  const percent = total === null || left === null ? null : remainingPercent(total, left);
  return {
    ...(pkg.name ? { name: pkg.name } : {}),
    ...(total === null ? {} : { total: amount(total) }),
    used: amount(pkg.usedBytes),
    ...(left === null ? {} : { remaining: amount(left) }),
    ...(percent === null ? {} : { remainingPercent: percent }),
    ...(pkg.activatedAt ? { startedAt: iso(pkg.activatedAt) } : {}),
    ...(pkg.expiresAt ? { expiresAt: iso(pkg.expiresAt) } : {}),
    status: pkg.status,
  };
}

export function toEsimSummary(view: EsimView): EsimSummary {
  const usage = usageOf(view);
  return {
    id: view.id,
    planName: view.planName,
    destination: view.destination,
    ...(view.emoji ? { emoji: view.emoji } : {}),
    status: view.display.status,
    tone: view.display.tone,
    ...(view.remark ? { remark: view.remark } : {}),
    ...(view.iccid ? { iccidEnd: view.iccid.slice(-4) } : {}),
    ...(usage ? { usage } : {}),
    ...(view.expiresAt ? { expiresAt: iso(view.expiresAt) } : {}),
  };
}

/** Installing is offered while the eSIM can still be used, and only with a code. */
const INSTALLABLE = new Set(["ready_to_install", "installed", "in_use", "data_used_up", "no_active_package"]);

export async function toEsimDetail(view: EsimView, cancellation?: EsimDetail["cancellation"]): Promise<EsimDetail> {
  const code = view.installation?.activationCode ?? null;
  const links = installLinks(code);
  return {
    ...toEsimSummary(view),
    orderNumber: view.orderNumber,
    ...(view.iccid ? { iccid: view.iccid } : {}),
    ...(view.simId ? { simId: view.simId } : {}),
    dataLabel: view.dataLabel,
    validityDays: view.validityDays,
    ...(view.fulfilledAt ? { fulfilledAt: iso(view.fulfilledAt) } : {}),
    ...(view.activationDeadline ? { activationDeadline: iso(view.activationDeadline) } : {}),
    ...(view.topupDeadline ? { topupDeadline: iso(view.topupDeadline) } : {}),
    canInstall: view.display.canInstall,
    canTopup: view.display.canTopup,
    ...(code && INSTALLABLE.has(view.display.status)
      ? {
          install: {
            activationCode: code,
            ...(view.installation.smdpAddress ? { smdpAddress: view.installation.smdpAddress } : {}),
            ...(view.installation.matchingId ? { matchingId: view.installation.matchingId } : {}),
            qrImage: await QRCode.toDataURL(code, { width: 320, margin: 2, errorCorrectionLevel: "M" }),
            ...(links ? { iosLink: links.ios, androidLink: links.android } : {}),
            ...(view.installation.apn ? { apn: view.installation.apn } : {}),
          },
        }
      : {}),
    ...(view.customerLink ? { supplierLink: view.customerLink } : {}),
    ...(cancellation ? { cancellation } : {}),
  };
}

type Currency = Parameters<typeof toMoney>[1];

/** A listed destination (lib/esim/storefront/catalog.ts) in the contract's shape (APP-02). */
export function toEsimDestination(destination: Destination, currency: Currency): EsimDestination {
  return {
    slug: destination.slug,
    pathScope: destination.scope === "local" ? "local" : "multi",
    name: destination.name,
    ...(destination.emoji ? { emoji: destination.emoji } : {}),
    scope: destination.scope,
    ...(destination.continent ? { continent: destination.continent } : {}),
    countries: destination.countries.map((country) => country.code),
    ...(destination.fromPriceMinor !== null ? { fromPrice: toMoney(destination.fromPriceMinor / 100, currency) } : {}),
    planCount: destination.variantCount,
  };
}

export function toEsimDestinationDetail(destination: DestinationDetail, currency: Currency, filters?: PlanFilterView[]): EsimDestinationDetail {
  return {
    ...toEsimDestination(destination, currency),
    productId: destination.productId,
    productSlug: destination.productHandle,
    ...(destination.image ? { image: destination.image } : {}),
    countryNames: destination.countries,
    networks: destination.networks.map((network) => ({
      countryCode: network.countryCode,
      operator: network.operator,
      ...(network.network ? { network: network.network } : {}),
    })),
    plans: destination.variants.map((variant) => ({
      variantId: variant.variantId,
      name: variant.name,
      data: variant.dataValue,
      dataType: variant.dataType,
      ...(variant.days !== null ? { days: variant.days } : {}),
      price: toMoney(variant.priceMinor / 100, currency),
      ...(variant.perDay
        ? {
            perDay: {
              minDays: variant.perDay.minDays,
              maxDays: variant.perDay.maxDays,
              pricePerDay: toMoney(variant.perDay.priceMinor / 100, currency),
              ...discountTiers(variant.perDay.discounts, variant.perDay.minDays, variant.perDay.maxDays),
            },
          }
        : {}),
      topupMode: variant.topupMode,
      // ORD-03: only where every supplier behind the plan schedules activation.
      ...(variant.scheduledActivation ? { startDate: activationDateBounds() } : {}),
      ...(variant.productId && variant.productId !== destination.productId ? { productId: variant.productId } : {}),
      ...(variant.region ? { region: variant.region } : {}),
      ...(variant.operators?.length ? { operators: variant.operators } : {}),
      ...(filters?.length ? { facets: planFacets(variant) } : {}),
    })),
    ...(filters?.length ? { filters } : {}),
  };
}
