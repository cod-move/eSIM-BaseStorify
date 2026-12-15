import { mongoose } from "@/lib/db";
import type { EncryptedSecret } from "@/lib/auth/secret-box";
import type { NumberLineSnapshot } from "@/lib/esim/numbers/line";

const { Schema, models, model } = mongoose;

/**
 * A gift card (lib/esim/gift-cards): a code that gives whoever redeems it
 * money on their balance, one eSIM plan, or a phone number (a random ordinary
 * number from stock, held for the card from the day it is made).
 *
 * Made by the platform (Admin → eSIM → Gift cards, free) or bought by a
 * shopper through the normal checkout (`purchase`). The code is kept
 * encrypted for its owner to show again, with a keyed fingerprint to find it
 * by and its last characters for lists.
 *
 *   active → redeeming → redeemed
 *   active → cancelled (by its buyer or an admin; a bought card is refunded to the buyer's balance)
 *   active → expired (a bought card is refunded the same way)
 *
 * `redeeming` is the short claim while the redemption's order or credit is
 * made; a failure puts the card back to `active`.
 */

export type GiftCardKind = "balance" | "plan" | "number";
export type GiftCardStatus = "active" | "redeeming" | "redeemed" | "cancelled" | "expired";
export type GiftCardOrigin = "platform" | "shopper";

export interface GiftCardPlan {
  productId: mongoose.Types.ObjectId;
  variantId: mongoose.Types.ObjectId;
  /** The product's title and the variant's name when the card was made. */
  title: string;
  variantName: string;
  /** A day-priced plan's days. */
  days: number | null;
}

export interface GiftCardNumber {
  id: mongoose.Types.ObjectId;
  msisdn: string;
  /** The number line it is given as, priced when the card was made (first credit included). */
  line: NumberLineSnapshot;
}

export interface IEsimGiftCard extends mongoose.Document {
  code: EncryptedSecret;
  fingerprint: string;
  last4: string;
  kind: GiftCardKind;
  origin: GiftCardOrigin;
  /** The admin or shopper who made it. */
  creator: mongoose.Types.ObjectId;
  /** For a balance card the amount given; else what the card was worth when made. USD cents. */
  amountMinor: number;
  plan: GiftCardPlan | null;
  number: GiftCardNumber | null;
  /** A shopper's card: the order line that paid for it. */
  purchase: { order: mongoose.Types.ObjectId; orderNumber: string; lineIndex: number; paidMinor: number } | null;
  /** A few words from the giver, shown to whoever checks the code. */
  message: string | null;
  /** Admin's own note or batch name. */
  note: string | null;
  status: GiftCardStatus;
  expiresAt: Date;
  redeemedBy: mongoose.Types.ObjectId | null;
  redeemingAt: Date | null;
  redeemedAt: Date | null;
  /** The order a plan or number card was redeemed as. */
  redeemOrder: { id: mongoose.Types.ObjectId; orderNumber: string } | null;
  closedAt: Date | null;
  closedBy: mongoose.Types.ObjectId | null;
  /** What a bought card's cancellation or expiry gave back. */
  refund: { state: "done" | "manual" | "none"; amountMinor: number; note: string | null; at: Date } | null;
  /** How many times its owner showed the code. */
  views: number;
  history: Array<{ at: Date; event: string; detail?: string | null }>;
  createdAt: Date;
  updatedAt: Date;
}

const EncryptedSchema = new Schema({ version: Number, algorithm: String, iv: String, ciphertext: String, authTag: String }, { _id: false });

const EsimGiftCardSchema = new Schema<IEsimGiftCard>(
  {
    code: { type: EncryptedSchema, required: true, select: false },
    fingerprint: { type: String, required: true, unique: true },
    last4: { type: String, required: true },
    kind: { type: String, enum: ["balance", "plan", "number"], required: true, index: true },
    origin: { type: String, enum: ["platform", "shopper"], required: true, index: true },
    creator: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    amountMinor: { type: Number, required: true, min: 0, validate: Number.isInteger },
    plan: {
      type: new Schema(
        {
          productId: { type: Schema.Types.ObjectId, ref: "Product", required: true },
          variantId: { type: Schema.Types.ObjectId, required: true },
          title: { type: String, required: true },
          variantName: { type: String, default: "" },
          days: { type: Number, default: null },
        },
        { _id: false },
      ),
      default: null,
    },
    number: {
      type: new Schema(
        {
          id: { type: Schema.Types.ObjectId, ref: "EsimNumber", required: true },
          msisdn: { type: String, required: true },
          line: { type: Schema.Types.Mixed, required: true },
        },
        { _id: false },
      ),
      default: null,
    },
    purchase: {
      type: new Schema(
        {
          order: { type: Schema.Types.ObjectId, ref: "Order", required: true },
          orderNumber: { type: String, required: true },
          lineIndex: { type: Number, required: true },
          paidMinor: { type: Number, required: true },
        },
        { _id: false },
      ),
      default: null,
    },
    message: { type: String, default: null, trim: true, maxlength: 300 },
    note: { type: String, default: null, trim: true, maxlength: 200 },
    status: { type: String, enum: ["active", "redeeming", "redeemed", "cancelled", "expired"], default: "active", index: true },
    expiresAt: { type: Date, required: true },
    redeemedBy: { type: Schema.Types.ObjectId, ref: "User", default: null, index: true },
    redeemingAt: { type: Date, default: null },
    redeemedAt: { type: Date, default: null },
    redeemOrder: {
      type: new Schema({ id: { type: Schema.Types.ObjectId, ref: "Order", required: true }, orderNumber: { type: String, required: true } }, { _id: false }),
      default: null,
    },
    closedAt: { type: Date, default: null },
    closedBy: { type: Schema.Types.ObjectId, ref: "User", default: null },
    refund: {
      type: new Schema(
        {
          state: { type: String, enum: ["done", "manual", "none"], required: true },
          amountMinor: { type: Number, default: 0 },
          note: { type: String, default: null },
          at: { type: Date, required: true },
        },
        { _id: false },
      ),
      default: null,
    },
    views: { type: Number, default: 0 },
    history: {
      type: [
        new Schema({ at: { type: Date, required: true }, event: { type: String, required: true }, detail: { type: String, default: null } }, { _id: false }),
      ],
      default: [],
    },
  },
  { timestamps: true },
);

EsimGiftCardSchema.index({ "purchase.order": 1, "purchase.lineIndex": 1 }, { unique: true, partialFilterExpression: { "purchase.order": { $exists: true } } });
EsimGiftCardSchema.index({ status: 1, expiresAt: 1 });
EsimGiftCardSchema.index({ createdAt: -1 });

if (models.EsimGiftCard) {
  delete models.EsimGiftCard;
}

export const EsimGiftCard = model<IEsimGiftCard>("EsimGiftCard", EsimGiftCardSchema);
