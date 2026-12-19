import { mongoose } from "@/lib/db";

const { Schema, models, model } = mongoose;

/**
 * A shopper changing their sign-in email (lib/esim/account/email-change.ts):
 * one row per account, the address asked for and the latest code mailed to it.
 * Only the code's keyed hash is kept. MongoDB removes the row an hour after
 * the last send, when the send count no longer matters.
 */
export interface IEsimEmailChange extends mongoose.Document {
  user: mongoose.Types.ObjectId;
  newEmail: string;
  codeHash: string;
  /** Wrong tries against this code. */
  attempts: number;
  sentAt: Date;
  expiresAt: Date;
  /** The hour the sends are counted in, and how many so far. */
  windowStart: Date;
  sends: number;
  purgeAt: Date;
}

const EsimEmailChangeSchema = new Schema<IEsimEmailChange>({
  user: { type: Schema.Types.ObjectId, required: true },
  newEmail: { type: String, required: true, maxlength: 254 },
  codeHash: { type: String, required: true },
  attempts: { type: Number, default: 0 },
  sentAt: { type: Date, required: true },
  expiresAt: { type: Date, required: true },
  windowStart: { type: Date, required: true },
  sends: { type: Number, default: 1 },
  purgeAt: { type: Date, required: true },
});

EsimEmailChangeSchema.index({ user: 1 }, { unique: true });
EsimEmailChangeSchema.index({ purgeAt: 1 }, { expireAfterSeconds: 0 });

export const EsimEmailChange =
  (models.EsimEmailChange as mongoose.Model<IEsimEmailChange>) || model<IEsimEmailChange>("EsimEmailChange", EsimEmailChangeSchema);
