import "server-only";

import type { QueryFilter } from "mongoose";

import { mongoose } from "@/lib/db";
import { EsimNumber, type IEsimNumber } from "@/models/esim-number.model";
import { getEsimSettings } from "@/models/esim-pricing.model";
import { rechargeMinOf } from "@/lib/esim/numbers/settings";
import { numberCartLine } from "@/lib/esim/numbers/cart-line";
import type { NumberLineSnapshot } from "@/lib/esim/numbers/line";

/**
 * A number gift card's number: a random ordinary number (no premium) from
 * stock, with the smallest first credit the store allows. It is held for the
 * card from the moment the card exists (`reservation.giftCard`, until the
 * card's expiry), so the shop no longer lists it and nobody else can buy
 * it; whoever redeems the card gets it. Closing the card puts it back on sale.
 */

const onSale = (now: Date): QueryFilter<IEsimNumber> => ({
  customer: null,
  $or: [{ status: "available" }, { status: "reserved", "reservation.until": { $lt: now } }],
});

/** Ordinary numbers for sale now. */
export async function ordinaryNumbersInStock(now = new Date()): Promise<number> {
  return EsimNumber.countDocuments({ ...onSale(now), premiumMinor: 0 });
}

/** A random ordinary number for sale, not among `except`; null when there is none. */
export async function randomOrdinaryNumber(except: string[] = [], now = new Date()): Promise<string | null> {
  const skip = except.filter((id) => mongoose.isValidObjectId(id)).map((id) => new mongoose.Types.ObjectId(id));
  const [row] = await EsimNumber.aggregate<{ _id: mongoose.Types.ObjectId }>([
    { $match: { ...onSale(now), premiumMinor: 0, ...(skip.length ? { _id: { $nin: skip } } : {}) } },
    { $sample: { size: 1 } },
    { $project: { _id: 1 } },
  ]);
  return row ? String(row._id) : null;
}

export interface GiftNumberLine {
  line: NumberLineSnapshot;
  priceMinor: number;
  label: string;
}

/**
 * The number line a card gives, priced now (the number and the smallest
 * first credit, in USD). With `reserve` the number is held for `userId` for
 * the checkout's few minutes, as an ordinary number line is. A number that
 * has gone meanwhile is swapped for another random one (up to a few tries).
 */
export async function giftNumberLine(userId: string, preferred: string | undefined, options: { reserve?: boolean } = {}): Promise<GiftNumberLine | string> {
  const recharge = rechargeMinOf(await getEsimSettings());
  const tried: string[] = [];
  let candidate = preferred ?? (await randomOrdinaryNumber());
  for (let attempt = 0; attempt < 5 && candidate; attempt += 1) {
    const ordinary = mongoose.isValidObjectId(candidate) && (await EsimNumber.exists({ _id: candidate, premiumMinor: 0 }));
    const priced = ordinary ? await numberCartLine({ id: candidate, recharge }, userId, options) : "taken";
    if (typeof priced !== "string") return { line: priced.lineAttributes.number, priceMinor: priced.priceMinor, label: priced.label };
    if (!/taken/i.test(priced)) return priced;
    tried.push(candidate);
    candidate = await randomOrdinaryNumber(tried);
  }
  return "No phone numbers are in stock right now: try again later";
}

/**
 * Holds the number for the card until `until`. It must be on sale, or held by
 * `holder` for their checkout (the card's buyer, who just paid for it).
 */
export async function holdNumberForCard(input: {
  numberId: string;
  cardId: mongoose.Types.ObjectId;
  holder: string;
  until: Date;
  order?: mongoose.Types.ObjectId | null;
}): Promise<boolean> {
  if (!mongoose.isValidObjectId(input.numberId)) return false;
  const now = new Date();
  const holder = new mongoose.Types.ObjectId(input.holder);
  const held = await EsimNumber.findOneAndUpdate(
    {
      _id: input.numberId,
      customer: null,
      premiumMinor: 0,
      $or: [
        { status: "available" },
        { status: "reserved", "reservation.customer": holder, "reservation.giftCard": null },
        { status: "reserved", "reservation.until": { $lt: now } },
        { status: "reserved", "reservation.giftCard": input.cardId },
      ],
    },
    {
      $set: {
        status: "reserved",
        reservation: { customer: holder, until: input.until, giftCard: input.cardId, ...(input.order ? { order: input.order } : {}) },
      },
    },
    { returnDocument: "after" },
  ).lean();
  return Boolean(held);
}

/** Puts a closed card's number back on sale (if it is still held for the card). */
export async function releaseCardNumber(cardId: mongoose.Types.ObjectId): Promise<boolean> {
  const result = await EsimNumber.updateOne(
    { status: "reserved", customer: null, "reservation.giftCard": cardId },
    { $set: { status: "available", reservation: null } },
  );
  return result.modifiedCount > 0;
}
