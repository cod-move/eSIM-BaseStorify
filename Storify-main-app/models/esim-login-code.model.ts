import { mongoose } from "@/lib/db";

const { Schema, models, model } = mongoose;

/**
 * A sign-in code sent by email (the website's sign-in page,
 * lib/esim/auth/email-code.ts): one row per address, the latest code only.
 * The code itself is never kept, only its keyed hash. A row is written for
 * any address asked for, whether or not it has an account, so the answer and
 * the resend limits never tell which addresses do; only an account that may
 * use a code is actually mailed one.
 */
export interface IEsimLoginCode extends mongoose.Document {
  email: string;
  codeHash: string;
  /** Wrong tries against this code. */
  attempts: number;
  sentAt: Date;
  expiresAt: Date;
  /** The hour the sends are counted in, and how many so far. */
  windowStart: Date;
  sends: number;
  /** Removed by MongoDB after this: an hour past the last send, when the send count no longer matters. */
  purgeAt: Date;
}

const EsimLoginCodeSchema = new Schema<IEsimLoginCode>({
  email: { type: String, required: true, maxlength: 254 },
  codeHash: { type: String, required: true },
  attempts: { type: Number, default: 0 },
  sentAt: { type: Date, required: true },
  expiresAt: { type: Date, required: true },
  windowStart: { type: Date, required: true },
  sends: { type: Number, default: 1 },
  purgeAt: { type: Date, required: true },
});

EsimLoginCodeSchema.index({ email: 1 }, { unique: true });
EsimLoginCodeSchema.index({ purgeAt: 1 }, { expireAfterSeconds: 0 });

export const EsimLoginCode =
  (models.EsimLoginCode as mongoose.Model<IEsimLoginCode>) || model<IEsimLoginCode>("EsimLoginCode", EsimLoginCodeSchema);
