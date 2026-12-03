import { mongoose } from "@/lib/db";

const { Schema, models, model } = mongoose;

/**
 * A blank eSIM card held in advance for number replacements (new QR code
 * requests): a TopConnect profile with no number on it yet, entered ahead of
 * time so a person answering a request picks it by ICCID instead of pasting
 * the line. Once a number moves to it, it is `used` and names that number.
 *
 * `iccidKey` is the ICCID without TopConnect's sometimes-added trailing "F",
 * so the same card cannot be entered twice. `install` (LPA, PIN/PUK) is never
 * selected by default, as on a number.
 */
export type EsimBlankCardStatus = "available" | "used";

export interface IEsimBlankCard extends mongoose.Document {
  iccid: string;
  iccidKey: string;
  install: {
    lpa: string;
    pin1: string | null;
    puk1: string | null;
    pin2: string | null;
    puk2: string | null;
  };
  status: EsimBlankCardStatus;
  batch: string | null;
  usedBy: { number: mongoose.Types.ObjectId; msisdn: string; request: mongoose.Types.ObjectId | null; at: Date } | null;
  createdAt: Date;
  updatedAt: Date;
}

const EsimBlankCardSchema = new Schema<IEsimBlankCard>(
  {
    iccid: { type: String, required: true },
    iccidKey: { type: String, required: true },
    install: {
      type: new Schema(
        {
          lpa: { type: String, required: true },
          pin1: { type: String, default: null },
          puk1: { type: String, default: null },
          pin2: { type: String, default: null },
          puk2: { type: String, default: null },
        },
        { _id: false },
      ),
      required: true,
      select: false,
    },
    status: { type: String, enum: ["available", "used"], default: "available" },
    batch: { type: String, default: null },
    usedBy: {
      type: new Schema(
        {
          number: { type: Schema.Types.ObjectId, ref: "EsimNumber", required: true },
          msisdn: { type: String, required: true },
          request: { type: Schema.Types.ObjectId, ref: "EsimNumberRequest", default: null },
          at: { type: Date, required: true },
        },
        { _id: false },
      ),
      default: null,
    },
  },
  { timestamps: true },
);

EsimBlankCardSchema.index({ iccidKey: 1 }, { unique: true });
EsimBlankCardSchema.index({ status: 1, createdAt: -1 });

if (models.EsimBlankCard) {
  delete models.EsimBlankCard;
}

export const EsimBlankCard = model<IEsimBlankCard>("EsimBlankCard", EsimBlankCardSchema);
