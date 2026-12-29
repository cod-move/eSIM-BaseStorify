import { mongoose } from "@/lib/db";
import type { CoverageScope } from "@/lib/esim/providers/types";
import type { RoundingMode } from "@/lib/esim/pricing/price";
import type { MobileMenuSettings, MobileNavTab } from "@/lib/esim/storefront/mobile-nav";

const { Schema, models, model } = mongoose;

/**
 * Pricing policy (CAT-07): one settings document and any number of rules.
 * The arithmetic lives in lib/esim/pricing/price.ts.
 */

export interface IEsimPricingRule extends mongoose.Document {
  providerCode: string | null;
  countryCode: string | null;
  scope: CoverageScope | null;
  markupPercent: number;
  /** USD cents added after the markup. */
  fixedMarkupMinor: number;
  priority: number;
  enabled: boolean;
  note?: string;
  createdAt: Date;
  updatedAt: Date;
}

const EsimPricingRuleSchema = new Schema<IEsimPricingRule>(
  {
    providerCode: { type: String, default: null, lowercase: true, trim: true },
    countryCode: { type: String, default: null, uppercase: true, match: /^[A-Z]{2}$/ },
    scope: { type: String, enum: ["local", "regional", "global", null], default: null },
    markupPercent: { type: Number, required: true, min: -100, max: 1000 },
    fixedMarkupMinor: { type: Number, default: 0, min: 0 },
    priority: { type: Number, default: 0 },
    enabled: { type: Boolean, default: true },
    note: { type: String, maxlength: 200 },
  },
  { timestamps: true },
);

EsimPricingRuleSchema.index(
  { providerCode: 1, countryCode: 1, scope: 1 },
  { unique: true, partialFilterExpression: { enabled: true } },
);

export interface IEsimSettings extends mongoose.Document {
  /** Always "default": there is exactly one. */
  key: string;
  fxBufferPercent: number;
  defaultMarkupPercent: number;
  minMarginPercent: number;
  rounding: RoundingMode;
  /** Re-price automatically when a currency moves more than this since pricing. */
  repriceThresholdPercent: number;
  /** A day-pass slowed to at least this many kbps is shown as unlimited (lib/esim/catalog/data-kind.ts). */
  unlimitedMinSpeedKbps: number;
  /** The storefront category eSIM products are filed under. */
  categoryId: mongoose.Types.ObjectId | null;
  /** The hidden store product top-ups are sold as (lib/esim/topup/product.ts). */
  topupProductId: mongoose.Types.ObjectId | null;
  /** The hidden store product wallet top-ups are sold as (lib/esim/wallet/product.ts). */
  walletProductId: mongoose.Types.ObjectId | null;
  /** The hidden store product the old store's eSIMs are listed under on their import order (lib/esim/migration). */
  migratedProductId: mongoose.Types.ObjectId | null;
  /** The hidden store product a payment fee is charged as (lib/esim/payments/fee-line.ts). */
  paymentFeeProductId: mongoose.Types.ObjectId | null;
  /** The hidden store product a number card is sold as (lib/esim/numbers/product.ts). */
  numberProductId: mongoose.Types.ObjectId | null;
  /** The hidden store product a number's recharge or data package is sold as (lib/esim/numbers/product.ts). */
  numberTopupProductId: mongoose.Types.ObjectId | null;
  /** The hidden store product a gift card is sold as (lib/esim/gift-cards/product.ts). */
  giftCardProductId: mongoose.Types.ObjectId | null;
  /** Payment fees per checkout method (lib/esim/payments/fee-rules.ts): cents and percent. */
  paymentFees: Array<{ method: string; fixedMinor: number; percent: number }>;
  /** How checkout lists its payment methods (lib/esim/payments/checkout-display.ts): order, default and icons. */
  checkoutDisplay: { order: string[]; defaultMethod: string | null; icons: Array<{ method: string; url: string }>; webHidden: string[]; appHidden: string[] };
  /** Wallet top-ups (WAL-01): on/off, the amounts allowed and the fee, in cents and percent. */
  wallet: { enabled: boolean; minMinor: number; maxMinor: number; feeFixedMinor: number; feePercent: number };
  /** Cashback for paying with the balance (lib/esim/wallet/cashback.ts): on/off, basis points (500 is 5%), and when it was switched on. */
  cashback?: { enabled: boolean; percentBp: number; since: Date | null } | null;
  /** Gift cards (lib/esim/gift-cards): whether shoppers may buy them, the kinds offered, how long they last, the balance amounts. */
  giftCards?: { enabled: boolean; kinds: string[]; expiryDays: number; balanceMinMinor: number; balanceMaxMinor: number } | null;
  /** Paying in another currency (lib/esim/payments/pay-currency.ts): offered currencies, the default and the markup. */
  payCurrency: { enabled: string[]; defaultCurrency: string; markupPercent: number };
  /** Referrals (REF-02/06): see lib/esim/referral/rules.ts for what each setting means. */
  referral: {
    enabled: boolean;
    /** "credit": balance commission; "data": the data rewards below (二选一). */
    rewardType?: "credit" | "data";
    data?: { referrerMb: number; referrerOn: "signup" | "first_order"; inviteeMb: number; inviteeOn: "signup" | "first_order" };
    commissionType: "percent" | "fixed";
    commissionValue: number;
    validityDays: number;
    orderLimit: number;
    /** Percent of qualifying orders that earn nothing (扣量), picked by order id. */
    deductPercent?: number;
    holdDays: number;
    /** Phone number eSIMs' own commission rate, when enabled. */
    numbers?: { enabled: boolean; commissionType: "percent" | "fixed"; commissionValue: number };
    coupon: { enabled: boolean; type: "percentage" | "fixed"; value: number; days: number; minOrderMinor: number };
  };
  /** Customer KYC (KYC-03): countries whose plans need it unless a plan says otherwise. */
  kyc: { countries: string[] };
  /** Shopper reminders (NTF-03/04/05/07) and their thresholds. */
  reminders: { enabled: boolean; lowDataPercent: number; expiringHours: number; installDays: number };
  /** Number cards (NUM-04/08): the smallest recharge, in cents of TopConnect's currency; a number is always sold with one. */
  numbers: {
    rechargeMinMinor: number;
    /** The network code (MCC-MNC) last used to ask TopConnect for packages (a stock card is on no network). */
    packetMccmnc: string | null;
    /** A shopper may ask for a new QR code, for this fee off the card's credit (cents; 0 = free). */
    qrEnabled: boolean;
    qrFeeMinor: number;
  };
  /** Shopper cancellation (USR-07): on/off, the fee kept, where the rest goes. */
  cancellation: { enabled: boolean; feeFixedMinor: number; feePercent: number; refundTo: "balance" | "original" };
  /**
   * Order review (ORD-13): a paid order's eSIMs wait for a person before
   * anything is bought when the order is over `reviewOverMinor`, or when the
   * same buyer already paid for `maxOrders` eSIM orders in `windowHours`.
   * 0 switches a rule off.
   */
  risk: { reviewOverMinor: number; maxOrders: number; windowHours: number };
  /** The storefront bottom tab bar (lib/esim/storefront/mobile-nav.ts); empty keeps the store default. */
  mobileNav: { tabs: MobileNavTab[] };
  /** The storefront side menu: parts hidden and eSIM links added; empty keeps the store default. */
  mobileMenu: MobileMenuSettings;
  updatedAt: Date;
}

/** A bottom-bar tab or a side-menu link (lib/esim/storefront/mobile-nav.ts). */
const NAV_LINK = {
  _id: false,
  key: { type: String, required: true, maxlength: 40 },
  enabled: { type: Boolean, default: true },
  href: { type: String, maxlength: 500 },
  icon: { type: String, maxlength: 20 },
  labels: { type: Map, of: String },
};

const EsimSettingsSchema = new Schema<IEsimSettings>(
  {
    key: { type: String, required: true, unique: true, default: "default" },
    fxBufferPercent: { type: Number, default: 3, min: 0, max: 50 },
    defaultMarkupPercent: { type: Number, default: 50, min: -100, max: 1000 },
    minMarginPercent: { type: Number, default: 15, min: 0, max: 500 },
    rounding: { type: String, enum: ["none", "99", "49_99"], default: "99" },
    repriceThresholdPercent: { type: Number, default: 2, min: 0, max: 50 },
    unlimitedMinSpeedKbps: { type: Number, default: 512, min: 0, max: 100000 },
    categoryId: { type: Schema.Types.ObjectId, ref: "Category", default: null },
    topupProductId: { type: Schema.Types.ObjectId, ref: "Product", default: null },
    walletProductId: { type: Schema.Types.ObjectId, ref: "Product", default: null },
    migratedProductId: { type: Schema.Types.ObjectId, ref: "Product", default: null },
    paymentFeeProductId: { type: Schema.Types.ObjectId, ref: "Product", default: null },
    numberProductId: { type: Schema.Types.ObjectId, ref: "Product", default: null },
    numberTopupProductId: { type: Schema.Types.ObjectId, ref: "Product", default: null },
    giftCardProductId: { type: Schema.Types.ObjectId, ref: "Product", default: null },
    paymentFees: {
      type: [
        {
          _id: false,
          method: { type: String, required: true, maxlength: 40 },
          fixedMinor: { type: Number, default: 0, min: 0 },
          percent: { type: Number, default: 0, min: 0, max: 20 },
        },
      ],
      default: [],
    },
    checkoutDisplay: {
      order: { type: [{ type: String, maxlength: 60 }], default: [] },
      defaultMethod: { type: String, default: null, maxlength: 60 },
      icons: {
        type: [{ _id: false, method: { type: String, required: true, maxlength: 60 }, url: { type: String, required: true, maxlength: 1000 } }],
        default: [],
      },
      /** Switched on but not shown at the website's / the app's checkout. */
      webHidden: { type: [{ type: String, maxlength: 60 }], default: [] },
      appHidden: { type: [{ type: String, maxlength: 60 }], default: [] },
    },
    payCurrency: {
      enabled: { type: [String], default: [] },
      defaultCurrency: { type: String, default: "USD", uppercase: true },
      markupPercent: { type: Number, default: 2, min: 0, max: 20 },
    },
    wallet: {
      enabled: { type: Boolean, default: true },
      minMinor: { type: Number, default: 500, min: 100 },
      maxMinor: { type: Number, default: 100_000, min: 100 },
      feeFixedMinor: { type: Number, default: 0, min: 0 },
      feePercent: { type: Number, default: 0, min: 0, max: 50 },
    },
    cashback: {
      enabled: { type: Boolean, default: false },
      percentBp: { type: Number, default: 500, min: 1, max: 5000, validate: Number.isInteger },
      since: { type: Date, default: null },
    },
    giftCards: {
      enabled: { type: Boolean, default: true },
      kinds: { type: [{ type: String, enum: ["balance", "plan", "number"] }], default: ["balance", "plan", "number"] },
      expiryDays: { type: Number, default: 365, min: 1, max: 3650 },
      balanceMinMinor: { type: Number, default: 500, min: 100 },
      balanceMaxMinor: { type: Number, default: 50_000, min: 100 },
    },
    referral: {
      enabled: { type: Boolean, default: false },
      rewardType: { type: String, enum: ["credit", "data"], default: "credit" },
      data: {
        referrerMb: { type: Number, default: 1024, min: 0, max: 10_000_000 },
        referrerOn: { type: String, enum: ["signup", "first_order"], default: "first_order" },
        inviteeMb: { type: Number, default: 500, min: 0, max: 10_000_000 },
        inviteeOn: { type: String, enum: ["signup", "first_order"], default: "first_order" },
      },
      commissionType: { type: String, enum: ["percent", "fixed"], default: "percent" },
      commissionValue: { type: Number, default: 10, min: 0 },
      validityDays: { type: Number, default: 365, min: 0 },
      orderLimit: { type: Number, default: 0, min: 0 },
      deductPercent: { type: Number, default: 0, min: 0, max: 100 },
      holdDays: { type: Number, default: 14, min: 0, max: 365 },
      numbers: {
        enabled: { type: Boolean, default: false },
        commissionType: { type: String, enum: ["percent", "fixed"], default: "percent" },
        commissionValue: { type: Number, default: 10, min: 0 },
      },
      coupon: {
        enabled: { type: Boolean, default: false },
        type: { type: String, enum: ["percentage", "fixed"], default: "percentage" },
        value: { type: Number, default: 10, min: 0 },
        days: { type: Number, default: 30, min: 1 },
        minOrderMinor: { type: Number, default: 0, min: 0 },
      },
    },
    kyc: {
      countries: { type: [String], default: [] },
    },
    reminders: {
      enabled: { type: Boolean, default: true },
      lowDataPercent: { type: Number, default: 20, min: 1, max: 90 },
      expiringHours: { type: Number, default: 24, min: 1, max: 336 },
      installDays: { type: Number, default: 3, min: 1, max: 60 },
    },
    numbers: {
      rechargeMinMinor: { type: Number, default: 200, min: 100, max: 30_000 },
      packetMccmnc: { type: String, default: null, match: /^\d{5,6}$/ },
      qrEnabled: { type: Boolean, default: true },
      qrFeeMinor: { type: Number, default: 200, min: 0, max: 5000 },
    },
    cancellation: {
      enabled: { type: Boolean, default: false },
      feeFixedMinor: { type: Number, default: 0, min: 0 },
      feePercent: { type: Number, default: 0, min: 0, max: 100 },
      refundTo: { type: String, enum: ["balance", "original"], default: "balance" },
    },
    risk: {
      reviewOverMinor: { type: Number, default: 0, min: 0 },
      maxOrders: { type: Number, default: 0, min: 0, max: 1000 },
      windowHours: { type: Number, default: 24, min: 1, max: 720 },
    },
    mobileNav: {
      tabs: { type: [NAV_LINK], default: [] },
    },
    mobileMenu: {
      hidden: { type: [String], default: [] },
      links: { type: [NAV_LINK], default: [] },
    },
  },
  { timestamps: true },
);

if (models.EsimPricingRule) delete models.EsimPricingRule;
if (models.EsimSettings) delete models.EsimSettings;

export const EsimPricingRule = model<IEsimPricingRule>("EsimPricingRule", EsimPricingRuleSchema);
export const EsimSettings = model<IEsimSettings>("EsimSettings", EsimSettingsSchema);

export async function getEsimSettings(): Promise<IEsimSettings> {
  return EsimSettings.findOneAndUpdate(
    { key: "default" },
    { $setOnInsert: { key: "default" } },
    { upsert: true, returnDocument: "after", setDefaultsOnInsert: true },
  ) as Promise<IEsimSettings>;
}
