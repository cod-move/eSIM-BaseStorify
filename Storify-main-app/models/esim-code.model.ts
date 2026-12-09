import { mongoose } from "@/lib/db";
import type { EncryptedSecret } from "@/lib/auth/secret-box";

const { Schema, models, model } = mongoose;

/**
 * Card codes (卡密): a store product — or one variant of it — whose codes are
 * handed out one per unit when an order is paid (lib/esim/codes).
 *
 * `EsimCodeProduct` says which product (and variant) is sold as codes;
 * `variantId: null` covers every variant of the product that has no pool of
 * its own. `EsimCode` is one code, kept encrypted; `fingerprint` (a keyed
 * hash of the code) refuses the same code twice in a pool without reading
 * any code back.
 *
 *   available → sold (handed to an order line unit)
 *   available → void (taken off sale by an admin; never handed out)
 */
export interface IEsimCodeProduct extends mongoose.Document {
  product: mongoose.Types.ObjectId;
  variantId: mongoose.Types.ObjectId | null;
  /**
   * The sub-merchant selling it (the product's `vendorId`, for a merchant's
   * own product); null for the platform's own. Scopes the merchant's Card
   * codes page and who hears about its stock.
   */
  vendor: mongoose.Types.ObjectId | null;
  /** The product name (and variant) when it was set up, for lists. */
  name: string;
  active: boolean;
  /** How to use a code, shown with it on the order page and in the email. */
  instructions: string;
  /** The admins (and the merchant, for its own) are told once when the codes left fall to this (0 = never). */
  lowStockAt: number;
  lowStockNotifiedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const EsimCodeProductSchema = new Schema<IEsimCodeProduct>(
  {
    product: { type: Schema.Types.ObjectId, ref: "Product", required: true },
    variantId: { type: Schema.Types.ObjectId, default: null },
    vendor: { type: Schema.Types.ObjectId, ref: "Vendor", default: null },
    name: { type: String, required: true, trim: true },
    active: { type: Boolean, default: true },
    instructions: { type: String, default: "", maxlength: 2000 },
    lowStockAt: { type: Number, default: 5, min: 0 },
    lowStockNotifiedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

EsimCodeProductSchema.index({ product: 1, variantId: 1 }, { unique: true });
EsimCodeProductSchema.index({ vendor: 1, createdAt: -1 });

export type EsimCodeStatus = "available" | "sold" | "void";

export interface IEsimCode extends mongoose.Document {
  pool: mongoose.Types.ObjectId;
  /** The code, encrypted (lib/esim/secrets.ts). Never selected by default. */
  secret: EncryptedSecret;
  fingerprint: string;
  /** The last characters, for lists and the audit log. */
  hint: string;
  batch: string;
  status: EsimCodeStatus;
  /** The `EsimCodeOrder` it went to: a re-run of that job finds it again instead of taking another. */
  job: mongoose.Types.ObjectId | null;
  order: mongoose.Types.ObjectId | null;
  orderNumber: string;
  customer: mongoose.Types.ObjectId | null;
  soldAt: Date | null;
  /** When the buyer first showed it, and how often (website or app). */
  firstViewedAt: Date | null;
  views: number;
  voidedAt: Date | null;
  voidReason: string;
  createdAt: Date;
  updatedAt: Date;
}

const EsimCodeSchema = new Schema<IEsimCode>(
  {
    pool: { type: Schema.Types.ObjectId, ref: "EsimCodeProduct", required: true },
    secret: { type: Schema.Types.Mixed, required: true, select: false },
    fingerprint: { type: String, required: true },
    hint: { type: String, default: "" },
    batch: { type: String, default: "", trim: true },
    status: { type: String, enum: ["available", "sold", "void"], default: "available" },
    job: { type: Schema.Types.ObjectId, ref: "EsimCodeOrder", default: null },
    order: { type: Schema.Types.ObjectId, ref: "Order", default: null },
    orderNumber: { type: String, default: "" },
    customer: { type: Schema.Types.ObjectId, ref: "User", default: null },
    soldAt: { type: Date, default: null },
    firstViewedAt: { type: Date, default: null },
    views: { type: Number, default: 0 },
    voidedAt: { type: Date, default: null },
    voidReason: { type: String, default: "" },
  },
  { timestamps: true },
);

EsimCodeSchema.index({ pool: 1, fingerprint: 1 }, { unique: true });
EsimCodeSchema.index({ pool: 1, status: 1, createdAt: 1 });
EsimCodeSchema.index({ order: 1 });
EsimCodeSchema.index({ job: 1 }, { unique: true, partialFilterExpression: { job: { $type: "objectId" } } });
EsimCodeSchema.index({ customer: 1, soldAt: -1 });

/**
 * One unit of a paid code line: one code handed to it.
 *
 *   queued → fulfilled (a code is the order's)
 *   queued (`waitingStock`) — no code left: handed out when codes are added,
 *            or given up by an admin → failed
 *   queued → failed (the line's product is no longer sold as codes) —
 *            refunded like a failed eSIM; `refund` means the same as on
 *            `EsimFulfillment`
 */
export interface IEsimCodeOrder extends mongoose.Document {
  order: mongoose.Types.ObjectId;
  orderNumber: string;
  lineIndex: number;
  unit: number;
  pool: mongoose.Types.ObjectId | null;
  customer: mongoose.Types.ObjectId | null;
  /** The line's name when it was bought. */
  name: string;
  state: "queued" | "fulfilled" | "failed";
  waitingStock: boolean;
  code: mongoose.Types.ObjectId | null;
  lastError: { code: string; message: string; at: Date } | null;
  history: Array<{ at: Date; event: string; detail?: string }>;
  fulfilledAt: Date | null;
  deliveredAt: Date | null;
  refund: { state: "pending" | "done" | "manual"; amount: number; at: Date; note?: string } | null;
  createdAt: Date;
  updatedAt: Date;
}

const EsimCodeOrderSchema = new Schema<IEsimCodeOrder>(
  {
    order: { type: Schema.Types.ObjectId, ref: "Order", required: true },
    orderNumber: { type: String, required: true },
    lineIndex: { type: Number, required: true, min: 0 },
    unit: { type: Number, required: true, min: 0 },
    pool: { type: Schema.Types.ObjectId, ref: "EsimCodeProduct", default: null },
    customer: { type: Schema.Types.ObjectId, ref: "User", default: null },
    name: { type: String, default: "" },
    state: { type: String, enum: ["queued", "fulfilled", "failed"], default: "queued", index: true },
    waitingStock: { type: Boolean, default: false },
    code: { type: Schema.Types.ObjectId, ref: "EsimCode", default: null },
    lastError: {
      type: new Schema({ code: String, message: String, at: Date }, { _id: false }),
      default: null,
    },
    history: {
      type: [new Schema({ at: Date, event: String, detail: String }, { _id: false })],
      default: [],
    },
    fulfilledAt: { type: Date, default: null },
    deliveredAt: { type: Date, default: null },
    refund: {
      type: new Schema(
        {
          state: { type: String, enum: ["pending", "done", "manual"], required: true },
          amount: { type: Number, default: 0 },
          at: { type: Date, required: true },
          note: { type: String },
        },
        { _id: false },
      ),
      default: null,
    },
  },
  { timestamps: true },
);

EsimCodeOrderSchema.index({ order: 1, lineIndex: 1, unit: 1 }, { unique: true });
EsimCodeOrderSchema.index({ customer: 1, createdAt: -1 });
EsimCodeOrderSchema.index({ state: 1, waitingStock: 1, pool: 1 });

for (const name of ["EsimCodeProduct", "EsimCode", "EsimCodeOrder"]) {
  if (models[name]) delete models[name];
}

export const EsimCodeProduct = model<IEsimCodeProduct>("EsimCodeProduct", EsimCodeProductSchema);
export const EsimCode = model<IEsimCode>("EsimCode", EsimCodeSchema);
export const EsimCodeOrder = model<IEsimCodeOrder>("EsimCodeOrder", EsimCodeOrderSchema);
