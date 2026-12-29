import { mongoose } from "@/lib/db";

const { Schema, models, model } = mongoose;

/**
 * Cashback given for paying an order with the balance: one per order (the
 * unique index is what gives it once), with the rate it was given at and what
 * refunds have taken back since. See lib/esim/wallet/cashback.ts.
 */
export interface IEsimCashback extends mongoose.Document {
  order: mongoose.Types.ObjectId;
  orderNumber: string;
  customer: mongoose.Types.ObjectId;
  currency: string;
  /** The order's own-eSIM lines and all its lines, at their prices, in minor units: refunds recompute with this share. */
  esimMinor: number;
  linesMinor: number;
  /** What the balance paid for the eSIMs, in minor units. */
  baseMinor: number;
  /** Basis points: 500 is 5%. Refunds recompute at this rate, whatever the setting is by then. */
  percentBp: number;
  amountMinor: number;
  /** The store-credit lot it was given as. */
  lot: mongoose.Types.ObjectId;
  /** Taken back off the balance after refunds, all told. */
  takenMinor: number;
  /** What the balance could not cover: left to the admins, never tried again. */
  shortMinor: number;
  /** A movement not in the ledger yet; the cron books it. */
  unbooked: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const amount = { type: Number, required: true, min: 0, validate: Number.isSafeInteger };

const EsimCashbackSchema = new Schema<IEsimCashback>(
  {
    order: { type: Schema.Types.ObjectId, ref: "Order", required: true, unique: true },
    orderNumber: { type: String, required: true },
    customer: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    currency: { type: String, required: true, uppercase: true },
    esimMinor: amount,
    linesMinor: amount,
    baseMinor: amount,
    percentBp: amount,
    amountMinor: amount,
    lot: { type: Schema.Types.ObjectId, ref: "StoreCreditTransaction", required: true },
    takenMinor: { ...amount, default: 0 },
    shortMinor: { ...amount, default: 0 },
    unbooked: { type: Boolean, default: true },
  },
  { timestamps: true },
);
EsimCashbackSchema.index({ unbooked: 1 }, { partialFilterExpression: { unbooked: true } });

if (models.EsimCashback) delete models.EsimCashback;

export const EsimCashback = model<IEsimCashback>("EsimCashback", EsimCashbackSchema);
