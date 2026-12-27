import "server-only";

import * as z from "zod";
import { mongoose } from "@/lib/db";
import { runTransaction } from "@/lib/db-transaction";
import { User } from "@/models";
import { EsimProductLink } from "@/models/esim-product-link.model";
import {
  EsimRewardAccount,
  EsimRewardDay,
  EsimRewardEntry,
  EsimTelegramLink,
  EsimTelegramPending,
  EsimTelegramSettings,
  getTelegramSettings,
  type IEsimRewardEntry,
} from "@/models/esim-telegram.model";
import { sendEmail } from "@/lib/email/email";
import { escapeHtml } from "@/lib/email/escape-html";
import { dayKey, hashSecret, isTimezone, newEmailCode, newLinkToken, periodStart, rollMb, withinCap, type LimitPeriod } from "@/lib/esim/telegram/rules";
import { hasLiveEsim } from "@/lib/esim/telegram/live-esim";
import { words, type BotLanguage } from "@/lib/esim/telegram/words";

/**
 * Telegram check-in rewards: linking a Telegram account to a store account
 * (from the website, or by a code mailed to the account), the daily check-in
 * in the store's groups, the balance, and spending it (lib/esim/telegram/redeem.ts).
 *
 * Every balance change runs in a transaction with its ledger row, and the
 * row's unique key makes a retried check-in or redemption count once.
 */

const LINK_TOKEN_MINUTES = 15;
const CODE_MINUTES = 10;
const CODE_ATTEMPTS = 5;
const CODE_SENDS_PER_HOUR = 3;

const isDuplicate = (error: unknown) => (error as { code?: number })?.code === 11000;
const oid = (id: string) => new mongoose.Types.ObjectId(id);

/** The Telegram user a message came from, as the webhook reads it. */
export interface TelegramSender {
  id: string;
  username: string | null;
  firstName: string | null;
  languageCode: string | null;
}

// ── Settings ─────────────────────────────────────────────────────────────

const LimitSchema = z.object({
  enabled: z.boolean(),
  period: z.enum(["day", "week", "month"]),
  capMb: z.number().int().min(1).max(100_000_000),
});

export const TelegramSettingsSchema = z
  .object({
    enabled: z.boolean(),
    groupIds: z.array(z.string().trim().regex(/^-?\d{1,20}$/, "A group ID is a number such as -1001234567890")).max(20),
    /** The group's invite link; empty for none. */
    groupLink: z
      .string()
      .trim()
      .max(300)
      .refine((value) => !value || /^https:\/\/(t\.me|telegram\.me)\/\S+$/i.test(value), "A Telegram link starts with https://t.me/"),
    /** Minutes before a check-in and its answer are deleted from the group; 0 = kept. */
    deleteAfterMinutes: z.number().int().min(0).max(1440),
    minMb: z.number().int().min(1).max(100_000),
    maxMb: z.number().int().min(1).max(100_000),
    dailyCapMb: z.number().int().min(0).max(100_000_000),
    /** The most a shopper without an eSIM in use gets from check-ins per period. */
    noEsimLimit: LimitSchema,
    /** The most a shopper with a bought eSIM or number in use gets from check-ins per period. */
    paidLimit: LimitSchema,
    timezone: z.string().trim().min(1).max(64).refine(isTimezone, "Unknown time zone"),
    items: z
      .array(
        z.object({
          id: z.string().optional(),
          variantId: z.string().regex(/^[a-f0-9]{24}$/),
          costMb: z.number().int().min(1).max(10_000_000),
          enabled: z.boolean(),
        }),
      )
      .max(100),
  })
  .refine((value) => value.minMb <= value.maxMb, { message: "The smallest amount is more than the largest", path: ["minMb"] });

export type TelegramSettingsInput = z.infer<typeof TelegramSettingsSchema>;

export interface RewardItemView {
  id: string;
  productId: string;
  variantId: string;
  name: string;
  costMb: number;
  enabled: boolean;
}

export interface NoEsimLimit {
  enabled: boolean;
  period: LimitPeriod;
  capMb: number;
}

function limitOf(saved: Partial<NoEsimLimit> | null | undefined, defaults: NoEsimLimit): NoEsimLimit {
  const rule = saved ?? {};
  const period = rule.period === "day" || rule.period === "week" || rule.period === "month" ? rule.period : defaults.period;
  return { enabled: rule.enabled ?? defaults.enabled, period, capMb: rule.capMb && rule.capMb > 0 ? rule.capMb : defaults.capMb };
}

/** The limit as saved, or its defaults (on, 300 MB a month) for settings saved before it existed. */
export function noEsimLimitOf(settings: { noEsimLimit?: Partial<NoEsimLimit> | null }): NoEsimLimit {
  return limitOf(settings.noEsimLimit, { enabled: true, period: "month", capMb: 300 });
}

/** The limit for paying shoppers as saved, or its defaults (off, 3 GB a month) for settings saved before it existed. */
export function paidLimitOf(settings: { paidLimit?: Partial<NoEsimLimit> | null }): NoEsimLimit {
  return limitOf(settings.paidLimit, { enabled: false, period: "month", capMb: 3072 });
}

/** The limit that applies to a shopper: the paying one with an eSIM or number in use, the other without. */
async function limitFor(
  settings: { noEsimLimit?: Partial<NoEsimLimit> | null; paidLimit?: Partial<NoEsimLimit> | null },
  userId: string,
  now: Date,
): Promise<{ rule: NoEsimLimit; paid: boolean }> {
  const paid = await hasLiveEsim(userId, now);
  return { rule: paid ? paidLimitOf(settings) : noEsimLimitOf(settings), paid };
}

export interface TelegramSettingsView {
  enabled: boolean;
  botUsername: string | null;
  groupIds: string[];
  groupLink: string | null;
  deleteAfterMinutes: number;
  minMb: number;
  maxMb: number;
  dailyCapMb: number;
  noEsimLimit: NoEsimLimit;
  paidLimit: NoEsimLimit;
  timezone: string;
  items: RewardItemView[];
}

export async function telegramSettingsView(): Promise<TelegramSettingsView> {
  const settings = await getTelegramSettings();
  return {
    enabled: settings.enabled,
    botUsername: settings.botUsername,
    groupIds: [...settings.groupIds],
    groupLink: settings.groupLink ?? null,
    deleteAfterMinutes: settings.deleteAfterMinutes ?? 0,
    minMb: settings.minMb,
    maxMb: settings.maxMb,
    dailyCapMb: settings.dailyCapMb,
    noEsimLimit: noEsimLimitOf(settings),
    paidLimit: paidLimitOf(settings),
    timezone: settings.timezone,
    items: settings.items.map((item) => ({
      id: String(item._id),
      productId: String(item.productId),
      variantId: String(item.variantId),
      name: item.name,
      costMb: item.costMb,
      enabled: item.enabled,
    })),
  };
}

/** The published eSIM variants an admin can offer, for the item picker (day-priced ones are left out). */
export async function redeemableVariants(): Promise<Array<{ productId: string; variantId: string; name: string; priceMinor: number }>> {
  const links = await EsimProductLink.find()
    .select({ product: 1, productSlug: 1, variants: 1 })
    .populate<{ product: { _id: unknown; title?: string; name?: string } | null }>("product", { title: 1, name: 1 })
    .lean();
  return links.flatMap((link) =>
    link.variants
      .filter((variant) => !variant.perDay)
      .map((variant) => ({
        productId: String(link.product?._id ?? ""),
        variantId: String(variant.variantId),
        name: `${link.product?.title || link.product?.name || link.productSlug} · ${variant.name}`,
        priceMinor: variant.priceMinor,
      }))
      .filter((variant) => variant.productId),
  );
}

export async function saveTelegramSettings(input: TelegramSettingsInput) {
  const before = await telegramSettingsView();
  const variants = new Map((await redeemableVariants()).map((variant) => [variant.variantId, variant]));
  const items = input.items.map((item) => {
    const variant = variants.get(item.variantId);
    if (!variant) throw new Error(`The eSIM ${item.variantId} is no longer published`);
    return {
      ...(item.id && mongoose.isValidObjectId(item.id) ? { _id: oid(item.id) } : {}),
      productId: oid(variant.productId),
      variantId: oid(variant.variantId),
      name: variant.name,
      costMb: item.costMb,
      enabled: item.enabled,
    };
  });
  await EsimTelegramSettings.updateOne(
    { key: "default" },
    {
      $set: {
        enabled: input.enabled,
        groupIds: [...new Set(input.groupIds.map((id) => id.trim()))],
        groupLink: input.groupLink.trim() || null,
        deleteAfterMinutes: input.deleteAfterMinutes,
        minMb: input.minMb,
        maxMb: input.maxMb,
        dailyCapMb: input.dailyCapMb,
        noEsimLimit: input.noEsimLimit,
        paidLimit: input.paidLimit,
        timezone: input.timezone,
        items,
      },
    },
    { upsert: true },
  );
  return { before, after: await telegramSettingsView() };
}

// ── Linking ──────────────────────────────────────────────────────────────

/** A one-time start link for the bot that links this account (from the website). */
export async function createLinkToken(userId: string): Promise<string> {
  const token = newLinkToken();
  const now = Date.now();
  // One live link per account: asking again replaces the last.
  await EsimTelegramPending.deleteMany({ kind: "token", user: oid(userId) });
  await EsimTelegramPending.create({
    kind: "token",
    tokenHash: hashSecret(token),
    user: oid(userId),
    expiresAt: new Date(now + LINK_TOKEN_MINUTES * 60_000),
    purgeAt: new Date(now + LINK_TOKEN_MINUTES * 60_000),
  });
  return token;
}

/** Links the account to this Telegram user, replacing any earlier link of either. Answers the account's email. */
async function link(userId: string, sender: TelegramSender, via: "website" | "email"): Promise<string> {
  await runTransaction("esim-telegram-link", async (session) => {
    await EsimTelegramLink.deleteMany({ $or: [{ user: oid(userId) }, { telegramUserId: sender.id }] }, { session });
    await EsimTelegramLink.create(
      [{ user: oid(userId), telegramUserId: sender.id, username: sender.username, firstName: sender.firstName, languageCode: sender.languageCode, via }],
      { session },
    );
  });
  const user = await User.findById(userId).select({ email: 1 }).lean<{ email?: string } | null>();
  return user?.email ?? "";
}

/** The bot's /start <token>: links the account that made the token. Null when it is unknown or expired. */
export async function consumeLinkToken(token: string, sender: TelegramSender): Promise<string | null> {
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(token)) return null;
  const pending = await EsimTelegramPending.findOneAndDelete({ kind: "token", tokenHash: hashSecret(token), expiresAt: { $gt: new Date() } }).lean();
  if (!pending?.user) return null;
  return link(String(pending.user), sender, "website");
}

export type CodeRequestResult = "sent" | "too_many";

/**
 * /bind <email>: mails a code to the account with that email. The answer is
 * the same whether or not there is such an account, so the bot cannot be used
 * to find out who has one.
 */
export async function requestEmailCode(sender: TelegramSender, email: string, language: BotLanguage): Promise<CodeRequestResult> {
  const now = Date.now();
  const existing = await EsimTelegramPending.findOne({ kind: "code", telegramUserId: sender.id }).lean();
  if (existing && existing.sends >= CODE_SENDS_PER_HOUR && existing.purgeAt.getTime() > now) return "too_many";
  const user = await User.findOne({ email: email.trim().toLowerCase() }).select({ _id: 1, email: 1 }).lean<{ _id: unknown; email: string } | null>();
  const code = newEmailCode();
  // The window of a few codes an hour starts at the first one and is kept by `purgeAt`.
  const windowOpen = existing && existing.purgeAt.getTime() > now;
  await EsimTelegramPending.updateOne(
    { kind: "code", telegramUserId: sender.id },
    {
      $set: {
        user: user ? user._id : null,
        codeHash: user ? hashSecret(code) : null,
        attempts: 0,
        expiresAt: new Date(now + CODE_MINUTES * 60_000),
        ...(windowOpen ? {} : { purgeAt: new Date(now + 60 * 60_000), sends: 1 }),
      },
      ...(windowOpen ? { $inc: { sends: 1 } } : {}),
    },
    { upsert: true },
  ).catch((error) => {
    // Two asks at the same moment race on the unique index; the other one's code stands.
    if (!isDuplicate(error)) throw error;
  });
  if (user) {
    const say = words(language);
    await sendEmail({
      to: user.email,
      subject: say.emailSubject,
      html: `<div style="font-family:Arial,Helvetica,sans-serif;max-width:640px;margin:0 auto;color:#222"><p>${say.emailBody(escapeHtml(code))}</p></div>`,
      category: "esim-telegram",
    }).catch(console.error);
  }
  return "sent";
}

export type CodeCheckResult = { ok: true; email: string } | { ok: false; reason: "wrong" | "expired" };

/** A 6-digit code sent to the bot: links the account the code was mailed to. */
export async function verifyEmailCode(sender: TelegramSender, code: string): Promise<CodeCheckResult> {
  const pending = await EsimTelegramPending.findOne({ kind: "code", telegramUserId: sender.id });
  if (!pending || !pending.codeHash || pending.expiresAt.getTime() <= Date.now() || pending.attempts >= CODE_ATTEMPTS) {
    return { ok: false, reason: "expired" };
  }
  if (pending.codeHash !== hashSecret(code.trim())) {
    await EsimTelegramPending.updateOne({ _id: pending._id }, { $inc: { attempts: 1 } });
    return { ok: false, reason: pending.attempts + 1 >= CODE_ATTEMPTS ? "expired" : "wrong" };
  }
  // Spent: a code links once.
  await EsimTelegramPending.updateOne({ _id: pending._id }, { $set: { codeHash: null } });
  if (!pending.user) return { ok: false, reason: "expired" };
  return { ok: true, email: await link(String(pending.user), sender, "email") };
}

export async function unlinkTelegram(userId: string): Promise<boolean> {
  const result = await EsimTelegramLink.deleteOne({ user: oid(userId) });
  return result.deletedCount > 0;
}

export async function linkOfTelegramUser(telegramUserId: string) {
  return EsimTelegramLink.findOne({ telegramUserId }).lean();
}

// ── Check-in ─────────────────────────────────────────────────────────────

/** Where a shopper stands against their limit: given so far this period, of how much. */
export interface CheckinLimit {
  /** The paying shoppers' limit (an eSIM or number in use), which buying more does not lift. */
  paid: boolean;
  period: LimitPeriod;
  capMb: number;
  usedMb: number;
}

export type CheckinResult =
  | { status: "ok"; mb: number; earnedMb: number; balanceMb: number; limit: CheckinLimit | null }
  | { status: "already"; earnedMb: number; balanceMb: number }
  | { status: "limit"; balanceMb: number; limit: CheckinLimit }
  | { status: "cap" }
  | { status: "not_linked" }
  | { status: "disabled" }
  | { status: "wrong_chat" };

class AlreadyCheckedIn extends Error {}
class CapReached extends Error {}
class LimitReached extends Error {}

/** Check-in data a shopper got from `since` (a day key) on. */
async function checkinMbSince(user: mongoose.Types.ObjectId, since: string, session: mongoose.ClientSession): Promise<number> {
  const [row] = await EsimRewardEntry.aggregate<{ mb: number }>([
    { $match: { user, kind: "checkin", day: { $gte: since } } },
    { $group: { _id: null, mb: { $sum: "$mb" } } },
  ]).session(session);
  return row?.mb ?? 0;
}

/**
 * A check-in by this Telegram user in this chat. Once a day per Telegram
 * account and per store account. A shopper without an eSIM in use gets at
 * most the limit's amount per period (lifted by buying an eSIM or a number);
 * one with an eSIM or number in use, at most the paying shoppers' limit.
 */
export async function checkIn(sender: TelegramSender, chatId: string, now = new Date()): Promise<CheckinResult> {
  const settings = await getTelegramSettings();
  if (!settings.enabled) return { status: "disabled" };
  if (!settings.groupIds.includes(chatId)) return { status: "wrong_chat" };
  const linked = await linkOfTelegramUser(sender.id);
  if (!linked) return { status: "not_linked" };
  const user = linked.user;
  const day = dayKey(now, settings.timezone);
  // Keeps the admin's view current: a shopper may change their @username or name in Telegram.
  if (linked.username !== sender.username || linked.firstName !== sender.firstName || linked.languageCode !== sender.languageCode) {
    await EsimTelegramLink.updateOne(
      { _id: linked._id },
      { $set: { username: sender.username, firstName: sender.firstName, languageCode: sender.languageCode } },
    ).catch(console.error);
  }
  const rolled = rollMb(settings.minMb, settings.maxMb);
  const { rule, paid } = await limitFor(settings, String(user), now);
  const limited = rule.enabled;
  const since = periodStart(day, rule.period);

  // The rows the transaction updates exist first: an upsert inside it could clash with a concurrent insert.
  await EsimRewardAccount.updateOne({ user }, { $setOnInsert: { user } }, { upsert: true }).catch((error) => {
    if (!isDuplicate(error)) throw error;
  });
  if (settings.dailyCapMb) {
    await EsimRewardDay.updateOne({ day }, { $setOnInsert: { day } }, { upsert: true }).catch((error) => {
      if (!isDuplicate(error)) throw error;
    });
  }

  try {
    const result = await runTransaction("esim-telegram-checkin", async (session) => {
      let mb = rolled;
      let limit: CheckinLimit | null = null;
      if (limited) {
        const before = await EsimRewardAccount.findOne({ user }).session(session).lean();
        if (before?.lastCheckinDay === day) throw new AlreadyCheckedIn();
        const usedMb = await checkinMbSince(user, since, session);
        limit = { paid, period: rule.period, capMb: rule.capMb, usedMb };
        mb = withinCap(rolled, usedMb, rule.capMb);
        if (mb <= 0) throw new LimitReached();
      }
      if (settings.dailyCapMb) {
        const today = await EsimRewardDay.findOne({ day }).session(session).lean();
        mb = withinCap(mb, today?.grantedMb ?? 0, settings.dailyCapMb); // from what the shopper's own limit left, not the roll
        if (mb <= 0) throw new CapReached();
        await EsimRewardDay.updateOne({ day }, { $inc: { grantedMb: mb, checkins: 1 } }, { session });
      }
      const account = await EsimRewardAccount.findOneAndUpdate(
        { user, lastCheckinDay: { $ne: day } },
        { $inc: { balanceMb: mb, earnedMb: mb, checkins: 1 }, $set: { lastCheckinDay: day } },
        { session, returnDocument: "after" },
      ).lean();
      if (!account) throw new AlreadyCheckedIn();
      await EsimRewardEntry.create(
        [{ user, kind: "checkin", mb, key: `checkin:${sender.id}:${day}`, day, telegramUserId: sender.id, chatId, status: "done" }],
        { session },
      );
      return { mb, earnedMb: account.earnedMb, balanceMb: account.balanceMb, limit: limit ? { ...limit, usedMb: limit.usedMb + mb } : null };
    });
    return { status: "ok", ...result };
  } catch (error) {
    if (error instanceof CapReached) return { status: "cap" };
    if (error instanceof LimitReached) {
      const account = await EsimRewardAccount.findOne({ user }).lean();
      return { status: "limit", balanceMb: account?.balanceMb ?? 0, limit: { paid, period: rule.period, capMb: rule.capMb, usedMb: rule.capMb } };
    }
    if (error instanceof AlreadyCheckedIn || isDuplicate(error)) {
      const account = await EsimRewardAccount.findOne({ user }).lean();
      return { status: "already", earnedMb: account?.earnedMb ?? 0, balanceMb: account?.balanceMb ?? 0 };
    }
    throw error;
  }
}

// ── Balance and history ──────────────────────────────────────────────────

export async function rewardAccountOf(userId: string) {
  const account = await EsimRewardAccount.findOne({ user: oid(userId) }).lean();
  return {
    balanceMb: account?.balanceMb ?? 0,
    earnedMb: account?.earnedMb ?? 0,
    spentMb: account?.spentMb ?? 0,
    checkins: account?.checkins ?? 0,
    lastCheckinDay: account?.lastCheckinDay ?? null,
  };
}

export interface RewardEntryView {
  id: string;
  kind: IEsimRewardEntry["kind"];
  mb: number;
  status: IEsimRewardEntry["status"];
  itemName: string | null;
  orderId: string | null;
  orderNumber: string | null;
  note: string | null;
  createdAt: string;
}

export function entryView(entry: IEsimRewardEntry): RewardEntryView {
  return {
    id: String(entry._id),
    kind: entry.kind,
    mb: entry.mb,
    status: entry.status,
    itemName: entry.itemName,
    orderId: entry.order ? String(entry.order) : null,
    orderNumber: entry.orderNumber,
    note: entry.note,
    createdAt: entry.createdAt.toISOString(),
  };
}

export interface RewardHistoryPage {
  items: RewardEntryView[];
  page: number;
  totalPages: number;
  total: number;
}

export const HISTORY_PER_PAGE = 20;

/** A shopper's ledger, newest first, a page at a time (a page past the end is the last). */
export async function rewardHistory(userId: string, page = 1, perPage = HISTORY_PER_PAGE): Promise<RewardHistoryPage> {
  const filter = { user: oid(userId) };
  const total = await EsimRewardEntry.countDocuments(filter);
  const totalPages = Math.max(1, Math.ceil(total / perPage));
  const at = Math.min(Math.max(1, Math.floor(page) || 1), totalPages);
  const rows = await EsimRewardEntry.find(filter)
    .sort({ createdAt: -1, _id: -1 })
    .skip((at - 1) * perPage)
    .limit(perPage)
    .lean<IEsimRewardEntry[]>();
  return { items: rows.map(entryView), page: at, totalPages, total };
}

/** The check-in limit as it stands for this shopper now; null when theirs is off. */
export async function checkinLimitOf(userId: string, now = new Date()): Promise<CheckinLimit | null> {
  const settings = await getTelegramSettings();
  const { rule, paid } = await limitFor(settings, userId, now);
  if (!rule.enabled) return null;
  const since = periodStart(dayKey(now, settings.timezone), rule.period);
  const [row] = await EsimRewardEntry.aggregate<{ mb: number }>([
    { $match: { user: oid(userId), kind: "checkin", day: { $gte: since } } },
    { $group: { _id: null, mb: { $sum: "$mb" } } },
  ]);
  return { paid, period: rule.period, capMb: rule.capMb, usedMb: row?.mb ?? 0 };
}

/** What the account page shows: the link, the balance, the history and what can be bought with it. */
export async function rewardsPage(userId: string, options: { historyPage?: number } = {}) {
  const [settings, linkRow, account, history, limit] = await Promise.all([
    getTelegramSettings(),
    EsimTelegramLink.findOne({ user: oid(userId) }).lean(),
    rewardAccountOf(userId),
    rewardHistory(userId, options.historyPage ?? 1),
    checkinLimitOf(userId),
  ]);
  return {
    // Shown only once the limit is reached: nothing is said while there is some left.
    limit: limit && limit.usedMb >= limit.capMb ? limit : null,
    enabled: settings.enabled,
    botUsername: settings.botUsername,
    groupLink: settings.groupLink ?? null,
    link: linkRow ? { username: linkRow.username, firstName: linkRow.firstName, linkedAt: linkRow.createdAt.toISOString() } : null,
    account,
    history,
    items: settings.items
      .filter((item) => item.enabled)
      .sort((a, b) => a.costMb - b.costMb)
      .map((item) => ({ id: String(item._id), name: item.name, costMb: item.costMb })),
  };
}

// ── Data given for other reasons (referrals) ─────────────────────────────

/**
 * Adds data to a shopper's balance once per `key`, with its ledger row, in a
 * transaction. False when that key was already given (a retried hook).
 */
export async function grantRewardData(input: {
  userId: string;
  mb: number;
  kind: "referral" | "invited";
  key: string;
  referralId?: string;
  note?: string;
}): Promise<boolean> {
  const mb = Math.floor(input.mb);
  if (!(mb > 0) || !mongoose.isValidObjectId(input.userId)) return false;
  const user = oid(input.userId);
  if (await EsimRewardEntry.exists({ key: input.key })) return false;
  await EsimRewardAccount.updateOne({ user }, { $setOnInsert: { user } }, { upsert: true }).catch((error) => {
    if (!isDuplicate(error)) throw error;
  });
  try {
    await runTransaction("esim-reward-grant", async (session) => {
      await EsimRewardEntry.create(
        [
          {
            user,
            kind: input.kind,
            mb,
            key: input.key,
            referral: input.referralId && mongoose.isValidObjectId(input.referralId) ? oid(input.referralId) : null,
            note: input.note ?? null,
            status: "done",
          },
        ],
        { session },
      );
      await EsimRewardAccount.updateOne({ user }, { $inc: { balanceMb: mb, earnedMb: mb } }, { session });
    });
    return true;
  } catch (error) {
    if (isDuplicate(error)) return false;
    throw error;
  }
}

// ── Admin ────────────────────────────────────────────────────────────────

/** An admin adds (+) or takes (−) data from a shopper's balance, with a reason. Never below zero. */
export async function adjustRewardBalance(input: { email: string; mb: number; note: string; by: string }) {
  const user = await User.findOne({ email: input.email.trim().toLowerCase() }).select({ _id: 1 }).lean<{ _id: mongoose.Types.ObjectId } | null>();
  if (!user) return { ok: false as const, reason: "no_user" as const };
  await EsimRewardAccount.updateOne({ user: user._id }, { $setOnInsert: { user: user._id } }, { upsert: true }).catch((error) => {
    if (!isDuplicate(error)) throw error;
  });
  const done = await runTransaction("esim-telegram-adjust", async (session) => {
    const account = await EsimRewardAccount.findOneAndUpdate(
      { user: user._id, ...(input.mb < 0 ? { balanceMb: { $gte: -input.mb } } : {}) },
      { $inc: { balanceMb: input.mb, ...(input.mb > 0 ? { earnedMb: input.mb } : {}) } },
      { session, returnDocument: "after" },
    ).lean();
    if (!account) return null;
    await EsimRewardEntry.create(
      [{ user: user._id, kind: "adjust", mb: input.mb, key: `adjust:${new mongoose.Types.ObjectId()}`, note: input.note, by: oid(input.by), status: "done" }],
      { session },
    );
    return account.balanceMb;
  });
  if (done === null) return { ok: false as const, reason: "not_enough" as const };
  return { ok: true as const, balanceMb: done };
}

/** A shopper's Telegram account as the admin sees it. */
export interface TelegramIdentity {
  telegramUserId: string;
  username: string | null;
  firstName: string | null;
}

export interface AdminRewardRow extends RewardEntryView {
  email: string | null;
  /** The Telegram account linked now (not necessarily the one a past check-in came from). */
  telegram: TelegramIdentity | null;
}

/** The ledger, newest first, a page at a time, with each shopper's email and Telegram account; `kind` narrows it. */
export async function adminRewardEntries(
  options: { kind?: IEsimRewardEntry["kind"]; page?: number; perPage?: number } = {},
): Promise<{ rows: AdminRewardRow[]; page: number; totalPages: number; total: number }> {
  const filter = options.kind ? { kind: options.kind } : {};
  const perPage = options.perPage ?? 50;
  // An estimate for the whole ledger (it grows by every check-in); an exact count for one kind.
  const total = options.kind ? await EsimRewardEntry.countDocuments(filter) : await EsimRewardEntry.estimatedDocumentCount();
  const totalPages = Math.max(1, Math.ceil(total / perPage));
  const page = Math.min(Math.max(1, Math.floor(options.page ?? 1) || 1), totalPages);
  const rows = await EsimRewardEntry.find(filter)
    .sort({ createdAt: -1, _id: -1 })
    .skip((page - 1) * perPage)
    .limit(perPage)
    .lean<IEsimRewardEntry[]>();
  const ids = [...new Set(rows.map((row) => String(row.user)))].map(oid);
  const [users, links] = await Promise.all([
    User.find({ _id: { $in: ids } }).select({ email: 1 }).lean<Array<{ _id: unknown; email?: string }>>(),
    EsimTelegramLink.find({ user: { $in: ids } }).lean(),
  ]);
  const emailOf = new Map(users.map((user) => [String(user._id), user.email ?? null]));
  const telegramOf = new Map(
    links.map((entry) => [String(entry.user), { telegramUserId: entry.telegramUserId, username: entry.username, firstName: entry.firstName }]),
  );
  return {
    rows: rows.map((row) => ({ ...entryView(row), email: emailOf.get(String(row.user)) ?? null, telegram: telegramOf.get(String(row.user)) ?? null })),
    page,
    totalPages,
    total,
  };
}

export interface AdminLinkRow extends TelegramIdentity {
  userId: string;
  email: string | null;
  via: "website" | "email";
  linkedAt: string;
  checkins: number;
  balanceMb: number;
  lastCheckinDay: string | null;
}

const LINKS_PER_PAGE = 30;
const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * The linked accounts, newest first, a page at a time. `search` matches the
 * email, the @username (with or without @), the name or the Telegram ID.
 */
export async function adminTelegramLinks(options: { search?: string; page?: number } = {}) {
  const term = options.search?.trim().replace(/^@/, "") ?? "";
  const filter: Record<string, unknown> = {};
  if (term) {
    const pattern = new RegExp(escapeRegex(term), "i");
    const byEmail = await User.find({ email: pattern }).select({ _id: 1 }).limit(200).lean<Array<{ _id: mongoose.Types.ObjectId }>>();
    filter.$or = [{ username: pattern }, { firstName: pattern }, { telegramUserId: term }, { user: { $in: byEmail.map((user) => user._id) } }];
  }
  const total = await EsimTelegramLink.countDocuments(filter);
  const totalPages = Math.max(1, Math.ceil(total / LINKS_PER_PAGE));
  const page = Math.min(Math.max(1, Math.floor(options.page ?? 1) || 1), totalPages);
  const links = await EsimTelegramLink.find(filter)
    .sort({ createdAt: -1 })
    .skip((page - 1) * LINKS_PER_PAGE)
    .limit(LINKS_PER_PAGE)
    .lean();
  const ids = links.map((entry) => entry.user);
  const [users, accounts] = await Promise.all([
    User.find({ _id: { $in: ids } }).select({ email: 1 }).lean<Array<{ _id: unknown; email?: string }>>(),
    EsimRewardAccount.find({ user: { $in: ids } }).lean(),
  ]);
  const emailOf = new Map(users.map((user) => [String(user._id), user.email ?? null]));
  const accountOf = new Map(accounts.map((account) => [String(account.user), account]));
  const rows: AdminLinkRow[] = links.map((entry) => {
    const account = accountOf.get(String(entry.user));
    return {
      userId: String(entry.user),
      email: emailOf.get(String(entry.user)) ?? null,
      telegramUserId: entry.telegramUserId,
      username: entry.username,
      firstName: entry.firstName,
      via: entry.via,
      linkedAt: entry.createdAt.toISOString(),
      checkins: account?.checkins ?? 0,
      balanceMb: account?.balanceMb ?? 0,
      lastCheckinDay: account?.lastCheckinDay ?? null,
    };
  });
  return { rows, page, totalPages, total };
}

/** Today's and all-time totals for the admin page. */
export async function rewardStats(now = new Date()) {
  const settings = await getTelegramSettings();
  const day = dayKey(now, settings.timezone);
  const [today, links, totals] = await Promise.all([
    EsimRewardEntry.aggregate<{ mb: number; count: number }>([
      { $match: { kind: "checkin", day } },
      { $group: { _id: null, mb: { $sum: "$mb" }, count: { $sum: 1 } } },
    ]),
    EsimTelegramLink.countDocuments(),
    EsimRewardAccount.aggregate<{ balance: number; earned: number; spent: number }>([
      { $group: { _id: null, balance: { $sum: "$balanceMb" }, earned: { $sum: "$earnedMb" }, spent: { $sum: "$spentMb" } } },
    ]),
  ]);
  return {
    day,
    todayCheckins: today[0]?.count ?? 0,
    todayMb: today[0]?.mb ?? 0,
    linkedAccounts: links,
    balanceMb: totals[0]?.balance ?? 0,
    earnedMb: totals[0]?.earned ?? 0,
    spentMb: totals[0]?.spent ?? 0,
  };
}
