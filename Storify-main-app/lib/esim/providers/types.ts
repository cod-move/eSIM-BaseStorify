/**
 * The contract every eSIM provider adapter implements.
 *
 * Shapes follow Stellar's wholesale API (plans, eSIMs, usage), which the
 * reviewed spec adopted as the platform's own model; other providers map onto
 * it inside their adapter. Adapters only call the provider and normalize —
 * they never touch the database, orders or the ledger, and never return
 * credentials. Every normalized object keeps the provider's original payload
 * in `raw` for audit and troubleshooting.
 */

import type { DayDiscount } from "@/lib/esim/pricing/day-discount";

export type JsonValue =
  | null
  | boolean
  | number
  | string
  | JsonValue[]
  | { [key: string]: JsonValue };
export type JsonObject = { [key: string]: JsonValue };

export type CoverageScope = "local" | "regional" | "global";

/** total: a fixed allowance; the daily kinds reset every day. */
export type DataType =
  | "total"
  | "unlimited"
  | "daily_throttled"
  | "daily_cutoff"
  | "lifetime";

export type BillingStart = "first_connection" | "first_installation" | "on_purchase";

/**
 * stack: added onto the current plan (validity stacks);
 * addon: a separate package with its own allowance and validity.
 */
export type TopupMode = "stack" | "addon" | "none";
export type TopupStackTarget = "data" | "days" | "data_and_days";
/**
 * before_expiry: must be bought before the current plan expires, after which
 * the eSIM is void; while_profile_exists: any time, the profile stays valid.
 */
export type TopupWindow = "before_expiry" | "while_profile_exists";

export interface TopupRule {
  supported: boolean;
  /** The provider's own wording, kept for display and audit. */
  type: string | null;
  mode: TopupMode;
  stackTarget: TopupStackTarget | null;
  window: TopupWindow | null;
  coverage: "same_area" | "any_area" | null;
  /** addon only: days without a live package before the provider reclaims the profile. */
  profileRetentionDays: number | null;
}

export interface Money {
  currency: string;
  /** Integer minor units (cents). */
  amountMinor: number;
}

export interface ProviderPlan {
  providerPlanId: string;
  sku: string | null;
  name: string;
  slug: string;
  /** Plans sharing it become variants of one storefront product. */
  productSlug: string;
  destination: string;
  emoji: string | null;
  coverage: {
    scope: CoverageScope;
    countries: Array<{ code: string; name: string }>;
    networks: Array<{ countryCode: string; operator: string; network: string | null }>;
    /** Countries the traffic breaks out in (landing IP). */
    breakoutIp: string[];
  };
  data: { megabytes: number; label: string; type: DataType };
  fairUse: { highSpeedGbPerDay: number | null; reducedSpeedMbps: number | null } | null;
  validityDays: number;
  /** configurable: the buyer picks the number of days, priced per day. */
  duration: { configurable: boolean; defaultDays: number; minDays: number; maxDays: number };
  speed: string[];
  tethering: boolean | null;
  activation: { billingStarts: BillingStart | null; preInstallDays: number | null };
  topup: TopupRule;
  /** `dayDiscounts`: for a day-priced plan, the supplier's multi-day tiers (its cost for N days is discounted by them). */
  cost: Money & { billingUnit: "plan" | "day"; dayDiscounts?: DayDiscount[] };
  bundles: Array<{ type: "vpn"; validityDays: number | null }>;
  /** Fields Stellar lacks but other providers carry. */
  extras: {
    voiceMinutes: number;
    smsCount: number;
    refundable: boolean;
    phoneNumberIncluded: boolean;
  };
  additionalInfo: string | null;
  available: boolean;
  providerUpdatedAt: string | null;
  raw: JsonObject;
}

export type FulfillmentStatus =
  | "pending"
  | "processing"
  | "fulfilled"
  | "failed"
  | "cancelled"
  | "refunded";

export type LifecycleStatus =
  | "not_installed"
  | "installed"
  | "in_use"
  | "depleted"
  | "expired"
  | "cancelled";

export type ProfileStatus =
  | "released"
  | "installed"
  | "enabled"
  | "disabled"
  | "deleted"
  | "unknown";

/** How an existing eSIM is addressed; providers key on different ids. */
export interface EsimRef {
  providerEsimId: string | null;
  simId: string | null;
  iccid: string | null;
}

export interface ProviderEsim extends EsimRef {
  status: FulfillmentStatus;
  usageAvailable: boolean;
  lifecycle: {
    status: LifecycleStatus | null;
    profileStatus: ProfileStatus | null;
    installed: boolean | null;
    installationDetectedAt: string | null;
    activationDetectedAt: string | null;
  };
  installation: {
    activationCode: string | null;
    smdpAddress: string | null;
    matchingId: string | null;
    qrCodeUrl: string | null;
    apn: string | null;
  };
  customerLink: string | null;
  bundles: Array<{
    type: "vpn";
    status: string | null;
    ready: boolean | null;
    accountNumber: string | null;
    validityDays: number | null;
    expiresAt: string | null;
  }>;
  fulfilledAt: string | null;
  expiresAt: string | null;
  /** The last day it can be installed, when the supplier says (RoamWifi `activateBefore`). */
  activationDeadline?: string | null;
  raw: JsonObject;
}

export interface PurchaseInput {
  providerPlanId: string;
  /** The stored plan's `sku` and supplier record, for a supplier that orders by more than the plan id (RoamWifi day-passes). */
  sku?: string | null;
  raw?: JsonObject | null;
  /** Only for duration-configurable plans. */
  durationDays: number | null;
  /** Stable per order line + unit; a retry with the same key must not buy twice. */
  idempotencyKey: string;
  /**
   * The day the plan should start (YYYY-MM-DD), for a supplier that schedules
   * activation (`supportsScheduledActivation`); null or absent = as usual.
   */
  activationDate?: string | null;
}

/** What a purchase still in progress needs to finish as it was asked (ORD-03). */
export interface PurchaseContext {
  activationDate?: string | null;
}

export interface PurchaseResult {
  /** fulfilled: `esim` is set; processing: poll queryPurchase later. */
  status: "fulfilled" | "processing" | "failed";
  providerOrderId: string;
  /** Wholesale amount actually charged, when the provider reports it. */
  charged: Money | null;
  esim: ProviderEsim | null;
  raw: JsonObject;
}

export interface ProviderUsage {
  totalBytes: number;
  usedBytes: number;
  remainingBytes: number;
  lifecycleStatus: LifecycleStatus | null;
  expiresAt: string | null;
  syncedAt: string | null;
  /** The provider's own snapshot may lag; it says so. */
  stale: boolean | null;
  raw: JsonObject;
  /**
   * The packages behind the totals, for a supplier that says (the plan and each
   * add-on, each with its own allowance and dates): the eSIM page lists them
   * instead of only the sum. Left out where the supplier gives one figure.
   */
  packages?: ProviderUsagePackage[];
}

export interface ProviderUsagePackage {
  name: string | null;
  /** Null for no fixed allowance (unlimited) or none given. */
  totalBytes: number | null;
  usedBytes: number;
  activatedAt: string | null;
  expiresAt: string | null;
  status: "new" | "active" | "depleted" | "expired";
}

/** A package's status from its figures and dates. */
export function usagePackageStatus(pkg: Pick<ProviderUsagePackage, "totalBytes" | "usedBytes" | "activatedAt" | "expiresAt">, now = new Date()): ProviderUsagePackage["status"] {
  if (pkg.expiresAt && Date.parse(pkg.expiresAt) <= now.getTime()) return "expired";
  if (pkg.totalBytes && pkg.usedBytes >= pkg.totalBytes) return "depleted";
  return pkg.activatedAt ? "active" : "new";
}

export interface ProviderTopupPlan {
  /** Opaque id the adapter accepts back in `topup`. */
  topupPlanId: string;
  name: string;
  megabytes: number;
  validityDays: number;
  cost: Money;
  raw: JsonObject;
  /** Where the top-up works, for a supplier that tops up other areas too: name, ISO codes, and the supplier's own id for it (the plan's `sku` when it renews that plan). */
  area?: { name: string; countryCodes: string[]; key?: string | null } | null;
  /** Offers sharing it are one package sold for different day counts. */
  dayGroup?: string | null;
  /**
   * A day pass the shopper tops up for a number of days they choose: `cost` is
   * per day, and the offer taken for `days` is `topupPlanIdForDays(topupPlanId, days)`.
   */
  perDay?: { minDays: number; maxDays: number; defaultDays: number; discounts?: DayDiscount[] } | null;
}

/** The offer id of a per-day top-up taken for a number of days: `<id>|<days>`. */
export function topupPlanIdForDays(topupPlanId: string, days: number): string {
  return `${topupPlanId}|${days}`;
}

export interface TopupInput {
  esim: EsimRef;
  topupPlanId: string;
  idempotencyKey: string;
}

export interface TopupResult {
  status: "completed" | "processing" | "failed";
  providerTopupId: string;
  raw: JsonObject;
}

export interface CancelResult {
  status: "cancelled" | "not_supported" | "unconfirmed";
  raw: JsonObject;
}

export type ProviderCapability =
  | "listPlans"
  | "purchase"
  | "usage"
  | "topup"
  | "cancel"
  /** `getPlan` is one quick call, so checkout can ask it whether a plan is still sold (CAT-09). */
  | "planLookup";

export interface EsimProviderAdapter {
  readonly code: string;
  readonly displayName: string;
  readonly capabilities: Readonly<Record<ProviderCapability, boolean>>;
  /**
   * Calls the supplier gives no idempotency key for: an uncertain answer to
   * one cannot be retried safely, so the caller stops and asks a person.
   */
  readonly nonIdempotent?: Readonly<{ topup?: boolean }>;
  /** Cheap authenticated call proving the credentials work. */
  probe(): Promise<{ message: string; metadata: JsonObject }>;
  /** The full catalogue, streamed so a large one never sits in memory whole. */
  listPlans(): AsyncIterable<ProviderPlan>;
  /** One plan's live state; null when the provider no longer has it. */
  getPlan(providerPlanId: string): Promise<ProviderPlan | null>;
  /**
   * The operators a plan uses in each country, from a call of its own (CAT-10),
   * for suppliers whose catalogue leaves them out. Absent where there is none.
   */
  planNetworks?(providerPlanId: string): Promise<Array<{ countryCode: string; operator: string; network: string | null }>>;
  purchase(input: PurchaseInput): Promise<PurchaseResult>;
  queryPurchase(providerOrderId: string, context?: PurchaseContext): Promise<PurchaseResult>;
  getEsim(ref: EsimRef): Promise<ProviderEsim>;
  getUsage(ref: EsimRef): Promise<ProviderUsage>;
  listTopupPlans(ref: EsimRef): Promise<ProviderTopupPlan[]>;
  topup(input: TopupInput): Promise<TopupResult>;
  /** A top-up that answered "processing", read again; suppliers without it are asked by repeating `topup` with the same key. */
  queryTopup?(providerTopupId: string): Promise<TopupResult>;
  cancel(ref: EsimRef): Promise<CancelResult>;
}

export type ProviderErrorCode =
  | "credentials_missing"
  | "not_found"
  | "unsupported"
  | "invalid_response"
  /** The request may or may not have reached the provider; never retry blindly. */
  | "uncertain"
  | "rejected";

export class ProviderError extends Error {
  constructor(
    readonly code: ProviderErrorCode,
    message: string,
    readonly httpStatus: number | null = null,
    readonly providerCode: string | null = null,
  ) {
    super(message);
    this.name = "ProviderError";
  }
}
