import "server-only";

import { mongoose } from "@/lib/db";
import { EsimBlankCard, type IEsimBlankCard } from "@/models/esim-blank-card.model";
import { EsimNumber } from "@/models/esim-number.model";
import { iccidKey, parseBlankCards, type BlankCardImportProblem, type ReplacementCard } from "@/lib/esim/numbers/import";

/**
 * Blank-card stock for new QR code requests (lib: models/esim-blank-card):
 * cards entered ahead of time, picked by ICCID when a number moves to a new
 * eSIM profile, then marked used with the number they went to.
 */

export interface BlankCardImportReport {
  imported: number;
  /** Already in the stock, or already a number's card here: left as they were. */
  existing: number;
  problems: BlankCardImportProblem[];
}

const iccidVariants = (iccid: string) => {
  const key = iccidKey(iccid);
  return [key, `${key}F`];
};

export async function importBlankCards(text: string, options: { batch?: string; dryRun?: boolean } = {}): Promise<BlankCardImportReport> {
  const { cards, problems } = parseBlankCards(text);
  if (!cards.length) return { imported: 0, existing: 0, problems };
  const keys = cards.map((card) => iccidKey(card.iccid));
  const [stocked, onNumbers] = await Promise.all([
    EsimBlankCard.find({ iccidKey: { $in: keys } }).select({ iccidKey: 1 }).lean<Array<{ iccidKey: string }>>(),
    EsimNumber.find({ iccid: { $in: cards.flatMap((card) => iccidVariants(card.iccid)) } }).select({ iccid: 1 }).lean<Array<{ iccid: string }>>(),
  ]);
  const taken = new Set([...stocked.map((row) => row.iccidKey), ...onNumbers.map((row) => iccidKey(row.iccid))]);
  const fresh = cards.filter((card) => !taken.has(iccidKey(card.iccid)));
  if (options.dryRun || !fresh.length) return { imported: options.dryRun ? fresh.length : 0, existing: cards.length - fresh.length, problems };
  const batch = options.batch?.trim() || null;
  let imported = 0;
  try {
    const written = await EsimBlankCard.insertMany(
      fresh.map((card) => ({
        iccid: card.iccid,
        iccidKey: iccidKey(card.iccid),
        install: { lpa: card.lpa, pin1: card.pin1, puk1: card.puk1, pin2: card.pin2, puk2: card.puk2 },
        status: "available",
        batch,
      })),
      { ordered: false },
    );
    imported = written.length;
  } catch (error) {
    // Two imports at once: the unique ICCID keeps one copy, the rest still go in.
    const inserted = (error as { insertedDocs?: unknown[]; result?: { insertedCount?: number } }).insertedDocs?.length;
    imported = inserted ?? (error as { result?: { insertedCount?: number } }).result?.insertedCount ?? 0;
  }
  return { imported, existing: cards.length - imported, problems };
}

export interface AdminBlankCard {
  id: string;
  iccid: string;
  /** The activation code's last characters, enough to tell cards apart. */
  lpaEnd: string;
  pins: number;
  status: IEsimBlankCard["status"];
  batch: string | null;
  usedBy: { numberId: string; msisdn: string; at: string } | null;
  createdAt: string;
}

export async function listBlankCards(filters: { status?: "available" | "used" | "all"; search?: string; limit?: number } = {}): Promise<{
  cards: AdminBlankCard[];
  available: number;
  used: number;
}> {
  const query: Record<string, unknown> = {};
  if (filters.status && filters.status !== "all") query.status = filters.status;
  const digits = filters.search?.replace(/[^0-9]/g, "");
  if (digits) query.iccidKey = { $regex: digits };
  const [rows, available, used] = await Promise.all([
    EsimBlankCard.find(query)
      .select("+install")
      .sort({ status: 1, createdAt: -1 })
      .limit(Math.min(Math.max(filters.limit ?? 50, 1), 200))
      .lean<Array<IEsimBlankCard & { _id: mongoose.Types.ObjectId }>>(),
    EsimBlankCard.countDocuments({ status: "available" }),
    EsimBlankCard.countDocuments({ status: "used" }),
  ]);
  return {
    available,
    used,
    cards: rows.map((row) => ({
      id: String(row._id),
      iccid: row.iccid,
      lpaEnd: `…${row.install.lpa.slice(-6)}`,
      pins: [row.install.pin1, row.install.puk1, row.install.pin2, row.install.puk2].filter(Boolean).length,
      status: row.status,
      batch: row.batch,
      usedBy: row.usedBy ? { numberId: String(row.usedBy.number), msisdn: row.usedBy.msisdn, at: row.usedBy.at.toISOString() } : null,
      createdAt: row.createdAt.toISOString(),
    })),
  };
}

/** Removes cards still in stock; a used card stays as the record of where the number went. */
export async function deleteBlankCards(ids: string[]): Promise<number> {
  const valid = ids.filter((id) => mongoose.isValidObjectId(id));
  if (!valid.length) return 0;
  const result = await EsimBlankCard.deleteMany({ _id: { $in: valid }, status: "available" });
  return result.deletedCount ?? 0;
}

/** A card still in stock, with its codes, as a new QR code request takes it. */
export async function availableBlankCard(id: string): Promise<(ReplacementCard & { id: string }) | null> {
  if (!mongoose.isValidObjectId(id)) return null;
  const row = await EsimBlankCard.findOne({ _id: id, status: "available" }).select("+install").lean<IEsimBlankCard & { _id: mongoose.Types.ObjectId }>();
  if (!row) return null;
  return { id: String(row._id), iccid: row.iccid, ...row.install };
}

/**
 * Marks the stock card with this ICCID used by the number (when there is
 * one in stock): picked from the list, or pasted by hand for a card that was
 * also entered ahead. False when another answer took it first.
 */
export async function useBlankCard(
  iccid: string,
  by: { number: mongoose.Types.ObjectId; msisdn: string; request: mongoose.Types.ObjectId | null },
): Promise<{ id: string } | null> {
  const row = await EsimBlankCard.findOneAndUpdate(
    { iccidKey: iccidKey(iccid), status: "available" },
    { $set: { status: "used", usedBy: { ...by, at: new Date() } } },
    { returnDocument: "after" },
  ).select({ _id: 1 });
  return row ? { id: String(row._id) } : null;
}

/** Puts a card back in stock when the move it was taken for did not go through. */
export async function returnBlankCard(id: string): Promise<void> {
  await EsimBlankCard.updateOne({ _id: id, status: "used" }, { $set: { status: "available", usedBy: null } });
}
