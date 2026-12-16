import { createHash } from "node:crypto";
import { countryCodeFromName } from "./countries";
import { continentOf } from "@/lib/esim/storefront/continents";
import { requestJson, type FetchLike } from "./http";
import {
  int,
  megabytesLabel,
  num,
  obj,
  objArray,
  parseLpa,
  slugify,
  str,
  strOrNull,
} from "./json";
import {
  ProviderError,
  type CancelResult,
  type CoverageScope,
  type EsimProviderAdapter,
  type EsimRef,
  type JsonObject,
  type JsonValue,
  type LifecycleStatus,
  type ProviderEsim,
  type ProviderPlan,
  type ProviderTopupPlan,
  type ProviderUsage,
  type PurchaseInput,
  type PurchaseResult,
  type TopupInput,
  type TopupResult,
  usagePackageStatus,
} from "./types";

/**
 * RoamWifi BPM API (https://bpm.roamwifi.hk), ported from the live esim_php
 * adapter.
 *
 * Form-encoded POSTs signed with an MD5 over the sorted parameters; a login
 * token (cached ~110 min, refreshed once on code -1) rides every call. The
 * catalogue is SKUs (a destination) each holding packages (an `apiCode` = a
 * plan). Countries arrive as English names only. An eSIM is addressed by the
 * order number that bought it plus its ICCID, so `providerEsimId` holds that
 * order number.
 *
 * Top-ups ("renew") add a separate package to the card; the default rule below
 * says so, and is overridable per provider until RoamWifi confirms the
 * renewal window in writing.
 */

const DEFAULT_BASE_URL = "https://bpm.roamwifi.hk";
/** RoamWifi's published signing key; overridable if they issue a private one. */
const DEFAULT_SIGN_KEY = "1234567890qwertyuiopasdfghjklzxc";
const TOKEN_TTL_MS = 110 * 60 * 1000;
const BYTES = { B: 1, KB: 1024, MB: 1024 ** 2, GB: 1024 ** 3, TB: 1024 ** 4 } as const;

const tokens = new Map<string, { token: string; expiresAt: number }>();

export interface RoamWifiOptions {
  phoneNumber: string;
  password: string;
  /** Settlement currency of the account (RoamWifi does not say per package). */
  currency?: string;
  signKey?: string;
  baseUrl?: string;
  fetch?: FetchLike;
}

export class RoamWifiAdapter implements EsimProviderAdapter {
  readonly code = "roamwifi";
  readonly displayName = "RoamWifi";
  readonly capabilities = {
    listPlans: true,
    purchase: true,
    usage: true,
    topup: true,
    cancel: true,
    // getPlan walks the whole catalogue.
    planLookup: false,
  } as const;

  private readonly phoneNumber: string;
  private readonly password: string;
  private readonly currency: string;
  private readonly signKey: string;
  private readonly baseUrl: string;
  private readonly fetcher: FetchLike;

  constructor(options: RoamWifiOptions) {
    this.phoneNumber = options.phoneNumber.trim();
    this.password = options.password;
    if (!this.phoneNumber || !this.password) {
      throw new ProviderError("credentials_missing", "RoamWifi phone number and password are required");
    }
    this.currency = (options.currency ?? "USD").toUpperCase();
    this.signKey = options.signKey || DEFAULT_SIGN_KEY;
    this.baseUrl = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, "");
    this.fetcher = options.fetch ?? fetch;
  }

  async probe() {
    const skus = await this.callList("api_esim/getSkus");
    return { message: "RoamWifi credentials accepted", metadata: { skus: skus.length } as JsonObject };
  }

  async *listPlans(): AsyncIterable<ProviderPlan> {
    for (const sku of await this.callList("api_esim/getSkus")) {
      const skuId = str(sku.skuid);
      if (!skuId) continue;
      const packageData = obj(await this.callData("api_esim/getPackages", { skuId }));
      for (const plan of mapSkuPlans(sku, packageData, this.currency)) yield plan;
    }
  }

  /** RoamWifi has no single-plan read; availability is its stock check. */
  async getPlan(providerPlanId: string) {
    const available = await this.callData("api_esim/verifyResourceByApiCode", {
      apiCode: providerPlanId,
      count: "1",
    });
    if (int(available) !== 1) return null;
    for await (const plan of this.listPlans()) {
      if (plan.providerPlanId === providerPlanId) return plan;
    }
    return null;
  }

  async purchase(input: PurchaseInput): Promise<PurchaseResult> {
    const common = {
      count: "1",
      otherOrderId: externalId(input.idempotencyKey),
      otherItemId: externalId(input.idempotencyKey),
      backInfo: "1",
      isSendEmail: "0",
      pdfLanguage: "en-US",
    };
    // A day-pass is ordered for its days through addEsimOrder (API doc 2.5:
    // skuId + priceId + daypassDays); the by-code order (2.24) has no days.
    const dayPass = input.durationDays !== null ? dayPassOrder(input) : null;
    const order = obj(
      dayPass
        ? await this.callData("api_esim/addEsimOrder", { ...dayPass, ...common })
        : await this.callData("api_esim/addEsimOrderByApiCode", { apiCode: input.providerPlanId, ...common }),
    );
    const orderNum = str(order.orderNum);
    if (!orderNum) throw new ProviderError("invalid_response", "RoamWifi order returned no order number");
    if (objArray(order.cardApiDtoList).length) return this.orderResult(orderNum, order);
    return this.queryPurchase(orderNum);
  }

  async queryPurchase(providerOrderId: string): Promise<PurchaseResult> {
    const order = obj(await this.callData("api_esim/getOrderInfo", { orderNum: providerOrderId }));
    return this.orderResult(providerOrderId, order);
  }

  async getEsim(ref: EsimRef) {
    const order = await this.cardOrder(ref);
    const card = objArray(order.cardApiDtoList)[0];
    if (!card) throw new ProviderError("not_found", "RoamWifi returned no card for the order");
    return mapCard(card, order);
  }

  async getUsage(ref: EsimRef): Promise<ProviderUsage> {
    // getESIMDetail (doc v2.13 §2.27, api_esim/getESIMDetail) is the card's own
    // record; the order (getOrderInfo) is the fallback when it does not answer.
    // Why getESIMDetail did not serve, kept in the answer's raw record for a person.
    let detailProblem: string | null = null;
    if (ref.iccid) {
      try {
        const detail = obj(await this.callData("api_esim/getESIMDetail", { iccid: ref.iccid }));
        if (objArray(detail.esimPackets).length || Object.keys(obj(detail.esimInfo)).length) return mapEsimDetail(detail);
        detailProblem = "getESIMDetail answered without the card";
      } catch (error) {
        if (error instanceof ProviderError && error.code === "uncertain") throw error;
        detailProblem = error instanceof Error ? error.message : String(error);
      }
    }
    const orderNum = ref.providerEsimId;
    if (!orderNum) throw new ProviderError("not_found", detailProblem ?? "RoamWifi needs the order number of the eSIM");
    let order = obj(await this.callData("api_esim/getOrderInfo", { orderNum }));
    if (!objArray(order.cardApiDtoList).length) order = await this.cardOrder(ref);
    const usage = mapOrderUsage(order, ref.iccid);
    return detailProblem ? { ...usage, raw: { ...usage.raw, getESIMDetailProblem: detailProblem } } : usage;
  }

  /**
   * The renewals an eSIM can take, asked three ways (doc v2.13): the ICCID's
   * packages at once (§2.21 getIccidSupportPackageInfo); else per SKU the
   * ICCID supports (§2.17, §2.19); else, as the live store does when the SKU
   * list comes back empty, per the SKU of the eSIM's own order.
   */
  async listTopupPlans(ref: EsimRef): Promise<ProviderTopupPlan[]> {
    if (!ref.iccid) throw new ProviderError("not_found", "RoamWifi lists renewals by ICCID");
    const iccid = ref.iccid;
    const plans = new Map<string, ProviderTopupPlan>();
    const add = (packageData: JsonObject, fallbackDisplay = "") => {
      const display = str(packageData.displayEn) || str(packageData.display) || fallbackDisplay || "RoamWifi";
      // A renewal may be for any area: each offer says which.
      const area = { name: display, countryCodes: countriesOf(packageData).map((country) => country.code), key: str(packageData.skuid) || str(packageData.skuId) || null };
      for (const pkg of packagesOf(packageData)) {
        if (pkg.flowType !== undefined && int(pkg.flowType) === 1) continue; // not renewable
        // A day-pass renews for days of the buyer's choosing (doc §2.12),
        // priced per day.
        if ((int(pkg.supportDaypass) ?? 0) > 0) {
          const offer = dayPassTopup(packageData, pkg, display, this.currency);
          if (offer && !plans.has(offer.topupPlanId)) plans.set(offer.topupPlanId, { ...offer, area });
          continue;
        }
        const apiCode = str(pkg.apiCode) || str(pkg.apicode) || str(pkg.apiCpde);
        if (!apiCode || plans.has(apiCode)) continue;
        plans.set(apiCode, {
          topupPlanId: apiCode,
          name: renewalName(display, pkg),
          megabytes: Math.round((bytes(pkg.flows, str(pkg.unit) || "GB") ?? 0) / BYTES.MB),
          validityDays: int(pkg.days) ?? 0,
          cost: { currency: this.currency, amountMinor: cents(pkg.price) },
          raw: pkg,
          area,
        });
      }
    };
    // Each way of asking may be refused; the refusals are kept, so an empty
    // answer says why instead of passing for "no top-ups".
    const refusals: string[] = [];
    const optional = async <T>(call: () => Promise<T>): Promise<T | null> => {
      try {
        return await call();
      } catch (error) {
        if (error instanceof ProviderError && error.code === "uncertain") throw error;
        refusals.push(error instanceof Error ? error.message : String(error));
        return null;
      }
    };

    // What each call answered, for the log when none offers a package.
    const steps: string[] = [];
    const packagesIn = (entries: JsonObject[]) => entries.reduce((sum, entry) => sum + packagesOf(entry).length, 0);

    const direct = await optional(() => this.callData("api_esim/getIccidSupportPackageInfo", { iccid }));
    const directEntries = Array.isArray(direct) ? objArray(direct) : [obj(direct)];
    for (const entry of directEntries) add(entry);
    steps.push(`getIccidSupportPackageInfo: ${direct === null ? "no data" : `${packagesIn(directEntries)} packages, fields ${Object.keys(directEntries[0] ?? {}).join(",") || (Array.isArray(direct) ? "[]" : typeof direct)}`}`);
    if (plans.size) {
      // That list may leave out the eSIM's own SKU (an Asia card got China's and
      // others'): its renewals, "this plan again", are asked for by SKU (§2.19).
      // Best effort: the list already has offers, so a failure here costs only the renewals.
      try {
        const own = await this.orderSkuId(ref);
        if (own && ![...plans.values()].some((plan) => plan.area?.key === own)) {
          const packageData = await this.callData("api_esim/getICCIDSkuSupportPackageInfo", { iccid, skuId: own });
          if (packageData) add({ skuid: own, ...obj(packageData) });
        }
      } catch {
        // keep what the ICCID list gave
      }
      return [...plans.values()];
    }

    let skus = (await optional(() => this.callList("api_esim/getICCIDSupportSkuInfo", { iccid }))) ?? [];
    steps.push(`getICCIDSupportSkuInfo: ${skus.length} SKUs`);
    if (!skus.length) {
      const skuId = await optional(() => this.orderSkuId(ref));
      steps.push(`order SKU: ${skuId ?? "none"}`);
      if (skuId) skus = [{ skuid: skuId }];
    }
    for (const sku of skus) {
      const skuId = str(sku.skuid) || str(sku.skuId);
      if (!skuId) continue;
      const packageData = await optional(() => this.callData("api_esim/getICCIDSkuSupportPackageInfo", { iccid, skuId }));
      steps.push(`getICCIDSkuSupportPackageInfo(${skuId}): ${packageData === null ? "no data" : `${packagesIn([obj(packageData)])} packages`}`);
      if (packageData) add(obj(packageData), str(sku.displayEn) || str(sku.display));
    }
    if (!plans.size) {
      throw new ProviderError("rejected", `RoamWifi offers no renewal for this eSIM (${[...steps, ...refusals].join("; ")})`.slice(0, 500));
    }
    return [...plans.values()];
  }

  /** The SKU the eSIM was bought as: from its own record, else its order. */
  private async orderSkuId(ref: EsimRef): Promise<string | null> {
    if (ref.iccid) {
      const detail = obj(await this.callData("api_esim/getESIMDetail", { iccid: ref.iccid }).catch(() => ({})));
      const fromDetail = objArray(detail.esimPackets).map((packet) => str(packet.skuId)).find(Boolean);
      if (fromDetail) return fromDetail;
    }
    if (!ref.providerEsimId) return null;
    const order = obj(await this.callData("api_esim/getOrderInfo", { orderNum: ref.providerEsimId }));
    return str(order.skuId) || str(order.skuid) || objArray(order.cardApiDtoList).map((card) => str(card.skuId) || str(card.skuid)).find(Boolean) || null;
  }

  async topup(input: TopupInput): Promise<TopupResult> {
    if (!input.esim.iccid) throw new ProviderError("not_found", "RoamWifi renews by ICCID");
    const dayPass = parseDayPassTopupId(input.topupPlanId);
    if (dayPass) {
      const renewed = obj(
        await this.callData("api_esim/renewCard", {
          iccid: input.esim.iccid,
          skuId: dayPass.skuId,
          priceId: dayPass.priceId,
          daypassDays: String(dayPass.days),
          otherOrderId: externalId(input.idempotencyKey),
          otherItemId: externalId(input.idempotencyKey),
          backInfo: "1",
          pdfLanguage: "en-US",
        }),
      );
      return { status: "completed", providerTopupId: str(renewed.orderNum) || input.idempotencyKey, raw: renewed };
    }
    const result = obj(
      await this.callData("api_esim/renewCardByApiCode", {
        iccid: input.esim.iccid,
        apiCode: input.topupPlanId,
        otherOrderId: externalId(input.idempotencyKey),
        otherItemId: externalId(input.idempotencyKey),
        backInfo: "1",
        pdfLanguage: "en-US",
      }),
    );
    return {
      status: "completed",
      providerTopupId: str(result.orderNum) || input.idempotencyKey,
      raw: result,
    };
  }

  async cancel(ref: EsimRef): Promise<CancelResult> {
    if (!ref.providerEsimId || !ref.iccid) {
      throw new ProviderError("not_found", "RoamWifi refunds by order number and ICCID");
    }
    const result = await this.callRaw("api_esim/refundOrder", {
      orderNum: ref.providerEsimId,
      iccids: ref.iccid,
      remark: "Cancelled by platform",
    });
    return { status: "cancelled", raw: result };
  }

  private orderResult(orderNum: string, order: JsonObject): PurchaseResult {
    const card = objArray(order.cardApiDtoList)[0];
    const priceCents = num(order.price) !== null ? cents(order.price) : null;
    const charged = priceCents !== null ? { currency: this.currency, amountMinor: priceCents } : null;
    if (!card || !str(card.iccid)) {
      return { status: "processing", providerOrderId: orderNum, charged, esim: null, raw: order };
    }
    return { status: "fulfilled", providerOrderId: orderNum, charged, esim: mapCard(card, order), raw: order };
  }

  /** The card's live state: the PDF re-issue returns fresher fields than order info. */
  private async cardOrder(ref: EsimRef): Promise<JsonObject> {
    const orderNum = ref.providerEsimId;
    if (!orderNum) throw new ProviderError("not_found", "RoamWifi needs the order number of the eSIM");
    try {
      const reissued = obj(await this.callData("api_esim/reDownOrderPDF", { orderNum, backInfo: "1" }));
      if (objArray(reissued.cardApiDtoList).length) return reissued;
    } catch (error) {
      if (!(error instanceof ProviderError) || error.code === "credentials_missing") throw error;
    }
    return obj(await this.callData("api_esim/getOrderInfo", { orderNum }));
  }

  private async callData(endpoint: string, payload: Record<string, string> = {}): Promise<JsonValue> {
    return (await this.callRaw(endpoint, payload)).data ?? null;
  }

  private async callList(endpoint: string, payload: Record<string, string> = {}): Promise<JsonObject[]> {
    return objArray(await this.callData(endpoint, payload));
  }

  private async callRaw(
    endpoint: string,
    payload: Record<string, string>,
    retry = true,
  ): Promise<JsonObject> {
    const params = { ...payload, token: await this.token() };
    const { ok, status, body } = await requestJson(this.fetcher, {
      method: "POST",
      url: `${this.baseUrl}/${endpoint}`,
      form: { ...params, sign: sign(params, this.signKey) },
    });
    if (!ok) {
      throw new ProviderError(
        status >= 500 ? "uncertain" : "rejected",
        `RoamWifi ${endpoint} failed with HTTP ${status}`,
        status,
      );
    }
    const code = str(body.code ?? body.Code);
    if (code === "-1" && retry) {
      tokens.delete(this.phoneNumber);
      return this.callRaw(endpoint, payload, false);
    }
    // Most answers mean success with code "0"; getESIMDetail (doc v2.13 §2.27)
    // with code 1 and status "Success".
    if (code !== "0" && !/^success$/i.test(str(body.status))) {
      throw new ProviderError(
        "rejected",
        `RoamWifi ${endpoint} refused: ${str(body.message) || `code ${code || "missing"}`}`,
        null,
        code || null,
      );
    }
    return body;
  }

  private async token(): Promise<string> {
    const cached = tokens.get(this.phoneNumber);
    if (cached && cached.expiresAt > Date.now()) return cached.token;
    const params = { phonenumber: this.phoneNumber, password: this.password };
    const { body } = await requestJson(this.fetcher, {
      method: "POST",
      url: `${this.baseUrl}/api_order/login`,
      form: { ...params, sign: sign(params, this.signKey) },
      timeoutMs: 20_000,
    });
    const token = str(obj(body.data).token);
    if (int(body.Code ?? body.code) !== 1 || !token) {
      throw new ProviderError("credentials_missing", "RoamWifi login was refused");
    }
    tokens.set(this.phoneNumber, { token, expiresAt: Date.now() + TOKEN_TTL_MS });
    return token;
  }
}

/** PHP rawurlencode: everything but A-Z a-z 0-9 - _ . ~ is percent-encoded. */
function rawUrlEncode(value: string) {
  return encodeURIComponent(value).replace(
    /[!'()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

/** Upper-case MD5 of rawurlencode(sorted "k=v" pairs joined + key); empty values are skipped. */
export function sign(params: Record<string, string>, signKey: string) {
  const pairs = Object.entries(params)
    .filter(([key, value]) => key !== "sign" && value !== "")
    .map(([key, value]) => `${key}=${value}`)
    .sort();
  return createHash("md5").update(rawUrlEncode(pairs.join("") + signKey)).digest("hex").toUpperCase();
}

function cents(value: JsonValue | undefined) {
  const amount = num(value);
  return amount !== null && amount > 0 ? Math.round(amount * 100) : 0;
}

/** "G", "GB", "GiB" → bytes per unit; anything unrecognised reads as MB. */
function unitOf(unit: string): number {
  const letter = unit.trim().toUpperCase().charAt(0);
  if (letter === "K") return BYTES.KB;
  if (letter === "G") return BYTES.GB;
  if (letter === "T") return BYTES.TB;
  if (letter === "B") return BYTES.B;
  return BYTES.MB;
}

function bytes(value: JsonValue | undefined, defaultUnit: string): number | null {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "number") return Math.round(value * unitOf(defaultUnit));
  const text = str(value);
  const match = text.match(/(\d+(?:\.\d+)?)\s*(B|KB|MB|GB|TB)/i);
  if (match) return Math.round(Number(match[1]) * unitOf(match[2]));
  const amount = num(text);
  return amount === null ? null : Math.round(amount * unitOf(defaultUnit));
}

/** "2026-11-01 10:00:00 (GMT+08:00)" and friends → ISO, or null. */
function date(value: JsonValue | undefined): string | null {
  const raw = str(value);
  // "(GMT+8)" says the time zone; without one the time is RoamWifi's own, GMT+8.
  const zone = raw.match(/\(GMT\s*([+-])\s*(\d{1,2})(?::?(\d{2}))?\)/i);
  const offset = zone ? `${zone[1]}${zone[2].padStart(2, "0")}:${zone[3] ?? "00"}` : "+08:00";
  const text = raw
    .replace(/\s*\(GMT[^)]*\)\s*/i, "")
    .replace(/\.(\d+)\s*$/, "")
    .trim();
  if (!text || text.toLowerCase() === "null") return null;
  const iso = text.includes("T") ? text : text.replace(" ", "T");
  const hasZone = /([+-]\d{2}:?\d{2}|Z)$/i.test(iso);
  const parsed = new Date(hasZone ? iso : `${iso.length === 10 ? `${iso}T00:00:00` : iso}${offset}`);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

/**
 * An eSIM's data and lifecycle from `api_esim/getOrderInfo`: its card (the
 * one with this ICCID) says the allowance as `data` ("10GB"), the data used
 * as `usedMB`, when it started and ends, and `dpStatus`. Past its end it is
 * expired; with nothing left, used up; otherwise as `dpStatus` says.
 */
export function mapOrderUsage(order: JsonObject, iccid?: string | null, now = new Date()): ProviderUsage {
  const cards = objArray(order.cardApiDtoList);
  const card = cards.find((entry) => iccid && str(entry.iccid) === iccid) ?? cards[0] ?? {};
  const unit = str(card.unit) || str(order.unit) || "GB";
  const totalBytes = bytes(card.data ?? card.flows ?? order.flows, unit) ?? 0;
  const usedBytes = bytes(card.usedMB ?? card.usedMb ?? order.usedMB ?? order.usedMb, "MB");
  const remainingBytes =
    bytes(card.remainingMb ?? card.remainingMB ?? order.remainingMb, "MB") ?? Math.max(totalBytes - (usedBytes ?? 0), 0);
  const expiresAt = date(card.endDate) ?? date(order.endDate);
  const started = Boolean(date(card.startDate));
  let lifecycleStatus: LifecycleStatus | null;
  if (expiresAt && new Date(expiresAt).getTime() <= now.getTime()) lifecycleStatus = "expired";
  else if (started && totalBytes > 0 && remainingBytes === 0) lifecycleStatus = "depleted";
  else lifecycleStatus = cardLifecycle(str(card.dpStatus), started);
  return {
    totalBytes,
    usedBytes: usedBytes ?? Math.max(totalBytes - remainingBytes, 0),
    remainingBytes,
    lifecycleStatus,
    expiresAt,
    syncedAt: now.toISOString(),
    stale: null,
    raw: order,
  };
}

/**
 * The eSIM's state from `api/base/getESIMDetail` (doc v2.11 §2.27): the
 * card's own record, fresher than the order's. Its `dpStatus` (Enable,
 * Disable, Delete, ACTIVE) is where the profile is on the phone, not whether
 * the plan still runs, so the lifecycle comes from the packages: one that has
 * started and not ended is in use (or used up); all ended is expired; none
 * started yet is installed or not by `dpStatus`. Usage adds up the packages
 * still running (a renewal is a package of its own), else the latest one.
 *
 * A package's `status` (RoamWifi): 0 active, 1 cancelled, -1 unpaid,
 * 2 completed, 3 unsubscription processing. Cancelled, unpaid and
 * unsubscribing packages are not counted; a completed one has ended whatever
 * its end date says. With only uncounted packages the eSIM is cancelled.
 */
export const ROAMWIFI_PACKAGE_STATUS = { active: 0, cancelled: 1, unpaid: -1, completed: 2, unsubscribing: 3 } as const;

export function mapEsimDetail(data: JsonObject, now = new Date()): ProviderUsage {
  const info = obj(data.esimInfo);
  const all = objArray(data.esimPackets).flatMap((packet) => objArray(packet.packageList));
  const statusOf = (pkg: JsonObject) => (pkg.status === undefined || pkg.status === null || str(pkg.status) === "" ? null : Number(pkg.status));
  const dropped = new Set<number>([ROAMWIFI_PACKAGE_STATUS.cancelled, ROAMWIFI_PACKAGE_STATUS.unpaid, ROAMWIFI_PACKAGE_STATUS.unsubscribing]);
  const packages = all.filter((pkg) => !dropped.has(statusOf(pkg) ?? NaN));
  const completed = (pkg: JsonObject) => statusOf(pkg) === ROAMWIFI_PACKAGE_STATUS.completed;
  const ends = (pkg: JsonObject) => date(pkg.endDate);
  const begins = (pkg: JsonObject) => date(pkg.beginDate);
  const running = packages.filter((pkg) => !completed(pkg) && begins(pkg) && (!ends(pkg) || new Date(ends(pkg)!).getTime() > now.getTime()));
  const unstarted = packages.filter((pkg) => !completed(pkg) && !begins(pkg));
  const latest = [...packages].sort((a, b) => (begins(b) ?? "").localeCompare(begins(a) ?? ""))[0];
  const counted = running.length ? running : unstarted.length ? unstarted : latest ? [latest] : [];
  const totalBytes = counted.reduce((sum, pkg) => sum + (bytes(pkg.flows, str(pkg.unit) || "GB") ?? 0), 0);
  const usedBytes = Math.min(counted.reduce((sum, pkg) => sum + (bytes(pkg.usedMb ?? pkg.usedMB, "MB") ?? 0), 0), totalBytes || Number.MAX_SAFE_INTEGER);
  const remainingBytes = Math.max(totalBytes - usedBytes, 0);
  const onPhone = ["ENABLE", "ENABLED", "ACTIVE", "DISABLE", "DISABLED"].includes(str(info.dpStatus).toUpperCase());
  const lastEnd = packages.map(ends).filter((value): value is string => Boolean(value)).sort().at(-1) ?? null;
  // `esimInfo.expireDate` is the profile's own deadline (install by); once a
  // package runs, the plan ends with the running packages.
  // A running package without an end date ends its `days` after it began.
  const endOrByDays = (pkg: JsonObject) => {
    const begin = begins(pkg);
    const days = int(pkg.days);
    return ends(pkg) ?? (begin && days ? new Date(new Date(begin).getTime() + days * 86_400_000).toISOString() : null);
  };
  const runningEnd = running.map(endOrByDays).filter((value): value is string => Boolean(value)).sort().at(-1) ?? null;
  const expiresAt = runningEnd ?? (unstarted.length ? date(info.expireDate) : null) ?? lastEnd ?? date(info.expireDate);
  let lifecycleStatus: LifecycleStatus | null;
  if (running.length) lifecycleStatus = totalBytes > 0 && remainingBytes === 0 ? "depleted" : "in_use";
  else if (unstarted.length) lifecycleStatus = onPhone ? "installed" : "not_installed";
  else if (packages.length) lifecycleStatus = "expired";
  else if (all.length) lifecycleStatus = "cancelled";
  else lifecycleStatus = null;
  // Each package bought on the card (the plan, renewals, day passes), oldest first.
  const listed = [...packages]
    .sort((a, b) => (begins(a) ?? "9999").localeCompare(begins(b) ?? "9999"))
    .map((pkg) => {
      const one = {
        name: str(pkg.name) || null,
        totalBytes: bytes(pkg.flows, str(pkg.unit) || "GB") ?? null,
        usedBytes: bytes(pkg.usedMb ?? pkg.usedMB, "MB") ?? 0,
        activatedAt: begins(pkg),
        expiresAt: endOrByDays(pkg),
      };
      return { ...one, status: completed(pkg) ? ("expired" as const) : usagePackageStatus(one, now) };
    });
  return { totalBytes, usedBytes, remainingBytes, lifecycleStatus, expiresAt, syncedAt: now.toISOString(), stale: false, raw: data, packages: listed };
}

/**
 * A card's `dpStatus` is where its profile is on the phone: ACTIVE, Enable,
 * Disable or Delete (doc v2.11). None of them means the plan was cancelled:
 * a profile switched off or deleted on the phone still has its plan. So a
 * card whose plan has started is in use whatever the phone says; before
 * that, a profile on the phone (ACTIVE, Enable, Disable) is installed and a
 * deleted or not yet downloaded one is not. Other codes go by `lifecycle`.
 */
function cardLifecycle(dpStatus: string, started: boolean): LifecycleStatus | null {
  const token = dpStatus.trim().toUpperCase();
  if (["ACTIVE", "ENABLE", "ENABLED", "DISABLE", "DISABLED", "DELETE", "DELETED"].includes(token)) {
    if (started) return "in_use";
    return token.startsWith("DELETE") ? "not_installed" : "installed";
  }
  if (started) return "in_use";
  return token ? lifecycle(token, null) : null;
}

/** dpStatus codes as the esim_php adapter learned them from live traffic. */
function lifecycle(dpStatus: string, expiresAt: string | null): LifecycleStatus | null {
  const token = dpStatus.toUpperCase().replace(/[^A-Z0-9-]+/g, "_");
  if (["2", "3", "5", "COMPLETED", "ENDED", "INVALID", "EXPIRED", "USED_EXPIRED", "UNUSED_EXPIRED"].includes(token)) {
    return "expired";
  }
  if (token === "USED_UP") return "depleted";
  if (["1", "4", "6", "7", "BLOCK", "BLOCKED", "DISABLE", "DISABLED", "CLOSED", "CANCEL", "CANCELED", "CANCELLED", "DELETE", "DELETED", "REVOKED"].includes(token)) {
    return "cancelled";
  }
  if (["0", "INUSE", "IN_USE", "ACTIVE", "ACTIVATED", "USING", "USED", "OPEN", "ENABLE", "ENABLED"].includes(token)) {
    return "in_use";
  }
  if (["INSTALLED", "DOWNLOAD", "DOWNLOADED"].includes(token)) return "installed";
  if (["-1", "AVAILABLE", "NOT_INSTALLED", "UNINSTALLED", "CREATED", "RELEASED", "PENDING"].includes(token)) {
    return "not_installed";
  }
  if (expiresAt && Date.parse(expiresAt) < Date.now()) return "expired";
  return null;
}

function mapCard(card: JsonObject, order: JsonObject): ProviderEsim {
  const activationCode = strOrNull(card.code) ?? strOrNull(card.activationCode);
  const lpa = parseLpa(activationCode);
  const expiresAt = date(card.endDate ?? order.endDate);
  return {
    providerEsimId: strOrNull(order.orderNum),
    simId: null,
    iccid: strOrNull(card.iccid),
    status: "fulfilled",
    usageAvailable: true,
    lifecycle: {
      status: cardLifecycle(str(card.dpStatus), Boolean(date(card.startDate))),
      profileStatus: null,
      installed: null,
      installationDetectedAt: null,
      activationDetectedAt: date(card.startDate),
    },
    installation: {
      activationCode,
      smdpAddress: strOrNull(card.sm_dp_address) ?? lpa.smdpAddress,
      matchingId: lpa.matchingId ?? strOrNull(card.activationCode),
      qrCodeUrl: strOrNull(card.pdfUrl),
      apn: strOrNull(card.apn),
    },
    customerLink: strOrNull(card.pdfUrl),
    bundles: [],
    fulfilledAt: null,
    expiresAt,
    activationDeadline: date(card.activateBefore),
    raw: card,
  };
}

function planName(display: string, pkg: JsonObject) {
  const showName = str(pkg.showName);
  if (showName) return showName;
  return `${display} ${str(pkg.flows)}${(str(pkg.unit) || "GB").toUpperCase()}/${str(pkg.days)} Days`.trim();
}

function countriesOf(packageData: JsonObject) {
  const names = [
    ...objArray(packageData.countryImageUrlDtoList).map((country) => str(country.nameEn) || str(country.name)),
    ...(Array.isArray(packageData.supportCountry) ? packageData.supportCountry.map((name) => str(name)) : []),
  ].filter(Boolean);
  const countries = new Map<string, string>();
  for (const name of names) {
    const code = countryCodeFromName(name);
    if (code && !countries.has(code)) countries.set(code, name);
  }
  return [...countries].map(([code, name]) => ({ code, name }));
}

function scopeOf(display: string, sku: JsonObject, countryCount: number): CoverageScope {
  const text = display.toLowerCase();
  if (/global|world/.test(text)) return "global";
  if (countryCount > 1) return "regional";
  // RoamWifi numbers regional SKUs from 1000 up.
  const countryCode = num(sku.countryCode);
  return countryCode !== null && countryCode >= 1000 ? "regional" : "local";
}

/**
 * RoamWifi rejects otherOrderId / otherItemId of 32 characters or more, and our
 * keys (`esim-<jobId>-<plan>`, `provider-topup:<id>`) run to ~40. A short key
 * goes through unchanged; a long one becomes a stable hash, so a retry still
 * sends the same id.
 */
export function externalId(key: string): string {
  if (/^[A-Za-z0-9_-]{1,31}$/.test(key)) return key;
  return `rw${createHash("sha256").update(key).digest("hex").slice(0, 29)}`;
}

/**
 * Where a RoamWifi plan's traffic breaks out, by RoamWifi's own rule: the Asia
 * SIM (dpid 21, APN mobile.three.com.hk) exits in Hong Kong, the Global SIM
 * (dpid 9, APN plus) in the United Kingdom. The package
 * names its APN in `premark` ("APN: …"); without dpid or APN, a plan covering
 * only Asian countries is taken for the Asia SIM.
 */
export function breakoutOf(pkg: JsonObject, countryCodes: string[]): string[] {
  const dpid = int(pkg.dpId) ?? int(pkg.dpid);
  const apn = /APN:\s*([^\s<]+)/i.exec(str(pkg.premark))?.[1]?.toLowerCase() ?? null;
  if (dpid === 21 || apn === "mobile.three.com.hk") return ["HK"];
  // The Global SIM (dpid 9, APN plus) exits in the United Kingdom.
  if (dpid === 9 || apn === "plus") return ["GB"];
  if (dpid !== null || apn !== null) return [];
  return countryCodes.length && countryCodes.every((code) => continentOf(code) === "asia") ? ["HK"] : [];
}

/**
 * The fair-use policy RoamWifi writes into a package's `premark`, e.g.
 * "Data Allowance at Full Speed: 300MB/Day (Network speed will be reduced to
 * 128kbps when data consumption exceeds 300MB)". Null when it says neither.
 */
export function fairUseOf(premark: string | null): { highSpeedGbPerDay: number | null; reducedSpeedMbps: number | null } | null {
  if (!premark) return null;
  const text = premark.replace(/<[^>]+>/g, " ");
  const allowance = text.match(/full\s*speed\s*:?\s*([\d.]+)\s*(KB|MB|GB|TB)\s*\/\s*day/i);
  const reduced = text.match(/reduced\s+to\s+([\d.]+)\s*(kbps|mbps|gbps)/i);
  const gb = allowance ? Number(allowance[1]) * ({ KB: 1 / 1000 ** 2, MB: 1 / 1000, GB: 1, TB: 1000 } as const)[allowance[2].toUpperCase() as "KB" | "MB" | "GB" | "TB"] : null;
  const mbps = reduced ? Number(reduced[1]) * ({ kbps: 1 / 1000, mbps: 1, gbps: 1000 } as const)[reduced[2].toLowerCase() as "kbps" | "mbps" | "gbps"] : null;
  const highSpeedGbPerDay = gb !== null && Number.isFinite(gb) ? Math.round(gb * 1000) / 1000 : null;
  const reducedSpeedMbps = mbps !== null && Number.isFinite(mbps) ? Math.round(mbps * 1000) / 1000 : null;
  return highSpeedGbPerDay === null && reducedSpeedMbps === null ? null : { highSpeedGbPerDay, reducedSpeedMbps };
}

/**
 * The fields that order a day-pass for the days bought (API doc 2.5): its
 * sku and price id, from the stored plan, and `daypassDays`.
 */
export function dayPassOrder(input: Pick<PurchaseInput, "providerPlanId" | "durationDays" | "sku" | "raw">): { skuId: string; priceId: string; daypassDays: string } {
  const days = input.durationDays;
  if (days === null || !Number.isInteger(days) || days < 1) {
    throw new ProviderError("rejected", `RoamWifi day-pass needs a whole number of days, got ${days}`);
  }
  const raw = input.raw ?? {};
  const skuId = input.sku || str(obj(raw.sku).skuid);
  const priceId = str(obj(raw.package).priceid);
  if (!skuId || !priceId) {
    throw new ProviderError("rejected", `RoamWifi day-pass ${input.providerPlanId} has no sku or price id to order with`);
  }
  return { skuId, priceId, daypassDays: String(days) };
}

export function mapSkuPlans(sku: JsonObject, packageData: JsonObject, currency: string): ProviderPlan[] {
  const display = str(packageData.displayEn) || str(packageData.display) || str(sku.display) || "RoamWifi";
  const countries = countriesOf(packageData);
  const scope = scopeOf(display, sku, countries.length);
  const productSlug = scope === "global" ? "global-esim" : `${slugify(display)}-esim`;

  return objArray(packageData.esimPackageDtoList).flatMap((pkg): ProviderPlan[] => {
    const apiCode = str(pkg.apiCode) || str(pkg.apicode);
    if (!apiCode) return [];
    const days = int(pkg.days) ?? 0;
    const megabytes = Math.round((bytes(pkg.flows, str(pkg.unit) || "GB") ?? 0) / BYTES.MB);
    const daypass = (int(pkg.supportDaypass) ?? 0) > 0;
    // A day-pass is sold for the days the buyer picks, minDay to maxDay, at
    // its price per day; RoamWifi needs the days on every day-pass order.
    const minDays = Math.max(1, int(pkg.minDay) ?? 1);
    const maxDays = Math.max(minDays, int(pkg.maxDay) ?? minDays);
    const configurable = daypass;
    const networks = objArray(pkg.networkDtoList);
    const reloadable = int(pkg.flowType) === 0;
    return [{
      providerPlanId: apiCode,
      sku: str(sku.skuid) || null,
      name: planName(display, pkg),
      slug: `roamwifi-${slugify(apiCode)}`,
      productSlug,
      destination: display,
      emoji: null,
      coverage: {
        scope,
        countries,
        networks: networks
          .map((network) => ({
            countryCode: countries.length === 1 ? countries[0].code : (countryCodeFromName(str(network.nameen) || str(network.nameEn)) ?? ""),
            operator: str(network.operator) || str(network.name),
            network: strOrNull(network.type),
          }))
          .filter((network) => network.operator),
        breakoutIp: breakoutOf(pkg, countries.map((country) => country.code)),
      },
      data: {
        megabytes,
        label: megabytesLabel(megabytes),
        // A day-pass resets daily; past the daily allowance it slows down
        // (the speed is in `premark`, read into fairUse below).
        type: daypass ? "daily_throttled" : "total",
      },
      fairUse: fairUseOf(strOrNull(pkg.premark)),
      validityDays: days,
      duration: configurable
        ? { configurable: true, defaultDays: Math.min(Math.max(days, minDays), maxDays), minDays, maxDays }
        : { configurable: false, defaultDays: days, minDays: days, maxDays: days },
      speed: [...new Set(networks.map((network) => str(network.type).toUpperCase()).filter(Boolean))],
      tethering: null,
      activation: { billingStarts: null, preInstallDays: null },
      topup: reloadable
        ? {
            supported: true,
            type: "RoamWifi renewal",
            mode: "addon",
            stackTarget: null,
            window: "while_profile_exists",
            // A renewal may be a package for any area, not only the card's own.
            coverage: "any_area",
            profileRetentionDays: null,
          }
        : {
            supported: false, type: null, mode: "none", stackTarget: null, window: null,
            coverage: null, profileRetentionDays: null,
          },
      // A configurable day-pass lists the price of its `days` (one, usually): per day.
      cost: configurable
        ? { currency, amountMinor: Math.round(cents(pkg.price) / Math.max(1, days)), billingUnit: "day" }
        : { currency, amountMinor: cents(pkg.price), billingUnit: "plan" },
      bundles: [],
      extras: { voiceMinutes: 0, smsCount: 0, refundable: false, phoneNumberIncluded: false },
      additionalInfo: strOrNull(pkg.premark)?.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim() ?? null,
      available: true,
      providerUpdatedAt: null,
      raw: { sku, package: pkg },
    }];
  });
}

/**
 * A package answer's package list: `esimPackageDtoList` in the catalogue, but
 * `esimPackageVoList` in the ICCID renewal answers (seen live); the doc writes
 * `esimpackageDtoList` too. Any of them is read.
 */
export function packagesOf(packageData: JsonObject): JsonObject[] {
  const key = Object.keys(packageData).find((name) => /^esimpackage(dto|vo)list$/i.test(name));
  return key ? objArray(packageData[key]) : [];
}

/**
 * A day-pass renewal: one offer, taken for the days the shopper picks within
 * the package's minDay–maxDay, at its price per day (`price` covers `days`,
 * usually one). The offer id is `daypass:<skuId>:<priceId>`; taken for some
 * days it becomes `daypass:<skuId>:<priceId>|<days>` (topupPlanIdForDays),
 * which carries what §2.12 needs.
 */
export function dayPassTopup(packageData: JsonObject, pkg: JsonObject, display: string, currency: string): ProviderTopupPlan | null {
  const skuId = str(packageData.skuid) || str(packageData.skuId);
  const priceId = str(pkg.priceid) || str(pkg.priceId);
  if (!skuId || !priceId) return null;
  const minDays = Math.max(1, int(pkg.minDay) ?? 1);
  const maxDays = Math.max(minDays, int(pkg.maxDay) ?? minDays);
  return {
    topupPlanId: `daypass:${skuId}:${priceId}`,
    name: renewalName(display, pkg),
    megabytes: Math.round((bytes(pkg.flows, str(pkg.unit) || "GB") ?? 0) / BYTES.MB),
    validityDays: minDays,
    cost: { currency, amountMinor: Math.round(cents(pkg.price) / Math.max(1, int(pkg.days) ?? 1)) },
    perDay: { minDays, maxDays, defaultDays: minDays },
    raw: pkg,
  };
}

/** A day-pass renewal taken for some days; the older `daypass:<sku>:<price>:<days>` of quotes already written too. */
export function parseDayPassTopupId(id: string): { skuId: string; priceId: string; days: number } | null {
  const match = /^daypass:([^:|]+):([^:|]+)[:|](\d+)$/.exec(id);
  return match ? { skuId: match[1], priceId: match[2], days: Number(match[3]) } : null;
}

/**
 * A renewal's name, always led by its area: a renewal may be for any area, and
 * RoamWifi's own `showName` ("1GB/3Days") does not say which.
 */
export function renewalName(display: string, pkg: JsonObject): string {
  const name = planName(display, pkg);
  return name.toLowerCase().includes(display.toLowerCase()) ? name : `${display} · ${name}`;
}
