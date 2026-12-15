import "server-only";

import * as z from "zod";
import { mongoose, connectDB } from "@/lib/db";
import { User } from "@/models";
import { EsimGiftCard } from "@/models/esim-gift-card.model";
import { getEsimSettings } from "@/models/esim-pricing.model";
import { escapeRegExp } from "@/lib/strings";
import { giftRow, type GiftCardRow } from "@/lib/esim/gift-cards/service";
import { giftCardSettingsOf, GIFT_CARD_KINDS, type GiftCardSettings } from "@/lib/esim/gift-cards/rules";
import { ordinaryNumbersInStock } from "@/lib/esim/gift-cards/numbers";

/** Admin → eSIM → Gift cards: every card, made by the platform or bought by shoppers, and the settings. */

export const GiftCardSettingsSchema = z
  .object({
    enabled: z.boolean(),
    kinds: z.array(z.enum(GIFT_CARD_KINDS)).max(3),
    expiryDays: z.number().int().min(1).max(3650),
    balanceMinMinor: z.number().int().min(100).max(10_000_000),
    balanceMaxMinor: z.number().int().min(100).max(10_000_000),
  })
  .refine((value) => value.balanceMaxMinor >= value.balanceMinMinor, {
    message: "The largest amount must be at least the smallest",
    path: ["balanceMaxMinor"],
  });

export async function getGiftCardSettings(): Promise<GiftCardSettings> {
  await connectDB();
  return giftCardSettingsOf((await getEsimSettings()).giftCards ?? null);
}

export async function saveGiftCardSettings(next: GiftCardSettings) {
  const before = await getGiftCardSettings();
  const settings = await getEsimSettings();
  settings.giftCards = { ...next, kinds: [...new Set(next.kinds)] };
  await settings.save();
  return { before, after: next };
}

export type GiftCardStatusFilter = "all" | "active" | "redeemed" | "cancelled" | "expired";

export interface GiftCardFilters {
  status?: GiftCardStatusFilter;
  kind?: string;
  origin?: string;
  /** Last characters of the code, an email (buyer or redeemer), an order number or a note. */
  search?: string;
  page?: number;
}

export interface AdminGiftCardRow extends GiftCardRow {
  creator: string | null;
  redeemer: string | null;
  msisdn: string | null;
  note: string | null;
  views: number;
  history: Array<{ at: string; event: string; detail: string | null }>;
}

const PAGE_SIZE = 25;

export async function listGiftCardsAdmin(filters: GiftCardFilters = {}) {
  await connectDB();
  const page = Math.max(1, Math.floor(filters.page ?? 1));
  const match: Record<string, unknown> = {};
  const now = new Date();
  if (filters.status === "active") Object.assign(match, { status: { $in: ["active", "redeeming"] }, expiresAt: { $gt: now } });
  else if (filters.status === "expired") match.$or = [{ status: "expired" }, { status: "active", expiresAt: { $lte: now } }];
  else if (filters.status === "redeemed" || filters.status === "cancelled") match.status = filters.status;
  if (filters.kind && (GIFT_CARD_KINDS as readonly string[]).includes(filters.kind)) match.kind = filters.kind;
  if (filters.origin === "platform" || filters.origin === "shopper") match.origin = filters.origin;
  const search = filters.search?.trim();
  if (search) {
    const pattern = new RegExp(escapeRegExp(search), "i");
    const or: Record<string, unknown>[] = [
      { last4: search.replace(/[\s-]/g, "").slice(-4).toUpperCase() },
      { note: pattern },
      { "purchase.orderNumber": pattern },
      { "redeemOrder.orderNumber": pattern },
      { "number.msisdn": search.replace(/\D/g, "") || "-" },
    ];
    if (search.includes("@")) {
      const users = await User.find({ email: pattern }).select({ _id: 1 }).limit(50).lean();
      const ids = users.map((user) => user._id);
      if (ids.length) or.push({ creator: { $in: ids } }, { redeemedBy: { $in: ids } });
    }
    match.$and = [{ $or: or }];
  }

  const [cards, total, counts, numbersInStock] = await Promise.all([
    EsimGiftCard.find(match)
      .sort({ createdAt: -1 })
      .skip((page - 1) * PAGE_SIZE)
      .limit(PAGE_SIZE)
      .lean(),
    EsimGiftCard.countDocuments(match),
    EsimGiftCard.aggregate<{ _id: string; count: number; amountMinor: number }>([
      { $group: { _id: "$status", count: { $sum: 1 }, amountMinor: { $sum: "$amountMinor" } } },
    ]),
    ordinaryNumbersInStock(),
  ]);
  const userIds = cards.flatMap((card) => [card.creator, card.redeemedBy]).filter(Boolean) as mongoose.Types.ObjectId[];
  const users = await User.find({ _id: { $in: userIds } })
    .select({ email: 1 })
    .lean<Array<{ _id: mongoose.Types.ObjectId; email: string }>>();
  const emailOf = new Map(users.map((user) => [String(user._id), user.email]));
  const rows: AdminGiftCardRow[] = cards.map((card) => ({
    ...giftRow(card as never),
    creator: emailOf.get(String(card.creator)) ?? null,
    redeemer: card.redeemedBy ? (emailOf.get(String(card.redeemedBy)) ?? null) : null,
    msisdn: card.number?.msisdn ?? null,
    note: card.note ?? null,
    views: card.views ?? 0,
    history: (card.history ?? []).slice(-10).map((entry) => ({ at: new Date(entry.at).toISOString(), event: entry.event, detail: entry.detail ?? null })),
  }));
  return {
    rows,
    total,
    page,
    pages: Math.max(1, Math.ceil(total / PAGE_SIZE)),
    counts: Object.fromEntries(counts.map((entry) => [entry._id, { count: entry.count, amountMinor: entry.amountMinor }])) as Record<
      string,
      { count: number; amountMinor: number }
    >,
    numbersInStock,
  };
}

export type GiftCardList = Awaited<ReturnType<typeof listGiftCardsAdmin>>;
