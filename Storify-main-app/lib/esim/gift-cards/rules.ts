/**
 * Gift cards, the parts with no database (pure): the settings with their
 * defaults, what a shopper's cart line asks for (`lineAttributes.giftCard`),
 * and which cards can still be redeemed or cancelled.
 *
 * Kinds:
 * - `balance` — money on the redeemer's balance (USD cents).
 * - `plan` — one eSIM of a chosen plan (a published eSIM variant; a
 *   day-priced plan with its days).
 * - `number` — a phone number: a random ordinary (no premium) number from
 *   stock with the smallest first credit, picked and held when the card is
 *   made; whoever redeems it gets that number.
 */

export const GIFT_CARD_KINDS = ["balance", "plan", "number"] as const;
export type GiftKind = (typeof GIFT_CARD_KINDS)[number];

export interface GiftCardSettings {
  /** Whether shoppers may buy gift cards (admins can always make them). */
  enabled: boolean;
  /** The kinds shoppers may buy. */
  kinds: GiftKind[];
  /** How long a card lasts from the day it is made. */
  expiryDays: number;
  balanceMinMinor: number;
  balanceMaxMinor: number;
}

export const GIFT_CARD_DEFAULTS: GiftCardSettings = {
  enabled: true,
  kinds: ["balance", "plan", "number"],
  expiryDays: 365,
  balanceMinMinor: 500,
  balanceMaxMinor: 50_000,
};

export const GIFT_MESSAGE_MAX = 300;
/** The most cards an admin makes in one go. */
export const GIFT_BATCH_MAX = 200;

const isKind = (value: unknown): value is GiftKind => GIFT_CARD_KINDS.includes(value as GiftKind);

export function giftCardSettingsOf(stored: (Omit<Partial<GiftCardSettings>, "kinds"> & { kinds?: readonly string[] }) | null | undefined): GiftCardSettings {
  const kinds = Array.isArray(stored?.kinds) ? stored.kinds.filter(isKind) : GIFT_CARD_DEFAULTS.kinds;
  return {
    enabled: stored?.enabled ?? GIFT_CARD_DEFAULTS.enabled,
    kinds: stored?.kinds ? [...new Set(kinds)] : GIFT_CARD_DEFAULTS.kinds,
    expiryDays: stored?.expiryDays ?? GIFT_CARD_DEFAULTS.expiryDays,
    balanceMinMinor: stored?.balanceMinMinor ?? GIFT_CARD_DEFAULTS.balanceMinMinor,
    balanceMaxMinor: stored?.balanceMaxMinor ?? GIFT_CARD_DEFAULTS.balanceMaxMinor,
  };
}

/** What a shopper's cart line asks for. */
export type GiftCardChoice =
  | { kind: "balance"; amount: number; message?: string }
  | { kind: "plan"; variantId: string; days?: number; message?: string }
  | { kind: "number"; message?: string; /** The number the cart picked; checkout holds it or picks another. */ numberId?: string };

const OBJECT_ID = /^[a-f0-9]{24}$/i;

/** The request's `giftCard` checked for shape. Throws a sentence a shopper can read. */
export function parseGiftCardChoice(value: unknown): GiftCardChoice {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Choose what the gift card gives");
  const input = value as Record<string, unknown>;
  const message = input.message === undefined || input.message === null ? undefined : String(input.message).trim().slice(0, GIFT_MESSAGE_MAX) || undefined;
  const withMessage = message ? { message } : {};
  if (input.kind === "balance") {
    const amount = input.amount;
    if (typeof amount !== "number" || !Number.isInteger(amount) || amount < 1 || amount > 100_000_000) {
      throw new Error("The amount must be a whole number of cents");
    }
    return { kind: "balance", amount, ...withMessage };
  }
  if (input.kind === "plan") {
    if (typeof input.variantId !== "string" || !OBJECT_ID.test(input.variantId)) throw new Error("Choose a plan");
    let days: number | undefined;
    if (input.days !== undefined && input.days !== null) {
      if (typeof input.days !== "number" || !Number.isInteger(input.days) || input.days < 1 || input.days > 3650) {
        throw new Error("The number of days must be a whole number");
      }
      days = input.days;
    }
    return { kind: "plan", variantId: input.variantId, ...(days ? { days } : {}), ...withMessage };
  }
  if (input.kind === "number") {
    const numberId = typeof input.numberId === "string" && OBJECT_ID.test(input.numberId) ? input.numberId : undefined;
    return { kind: "number", ...(numberId ? { numberId } : {}), ...withMessage };
  }
  throw new Error("Choose what the gift card gives");
}

/**
 * A choice from a request, or from a line settled earlier (`plan` / `number`
 * objects, as the cart and the app send a stored line back): what it asks for.
 */
export function giftChoiceFrom(value: unknown): GiftCardChoice {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const settled = value as { kind?: unknown; message?: unknown; plan?: { variantId?: unknown; days?: unknown } | null; number?: { id?: unknown } | null };
    const message = typeof settled.message === "string" ? { message: settled.message } : {};
    if (settled.kind === "plan" && settled.plan && typeof settled.plan === "object") {
      return parseGiftCardChoice({ kind: "plan", variantId: settled.plan.variantId, days: settled.plan.days ?? undefined, ...message });
    }
    if (settled.kind === "number" && settled.number && typeof settled.number === "object") {
      return parseGiftCardChoice({ kind: "number", numberId: settled.number.id, ...message });
    }
  }
  return parseGiftCardChoice(value);
}

/** Why a balance amount cannot be bought, or null. */
export function balanceProblem(amountMinor: number, settings: Pick<GiftCardSettings, "balanceMinMinor" | "balanceMaxMinor">): string | null {
  if (!Number.isInteger(amountMinor) || amountMinor < settings.balanceMinMinor || amountMinor > settings.balanceMaxMinor) {
    return `Choose between ${(settings.balanceMinMinor / 100).toFixed(2)} and ${(settings.balanceMaxMinor / 100).toFixed(2)}`;
  }
  return null;
}

/** The day a card made `now` stops working. */
export function giftExpiry(now: Date, days: number): Date {
  return new Date(now.getTime() + Math.max(1, Math.round(days)) * 86_400_000);
}

export type GiftStatus = "active" | "redeeming" | "redeemed" | "cancelled" | "expired";

/** How a card reads to whoever holds it: an active card past its day reads expired before the cron gets to it. */
export function giftStatusAt(card: { status: GiftStatus; expiresAt: Date | string }, now = new Date()): GiftStatus {
  if (card.status === "active" && new Date(card.expiresAt).getTime() <= now.getTime()) return "expired";
  return card.status;
}

/** Its buyer (or an admin) may cancel a card nobody has redeemed and that has not run out. */
export function canCancelGift(card: { status: GiftStatus; expiresAt: Date | string }, now = new Date()): boolean {
  return giftStatusAt(card, now) === "active";
}

/** The line's name in the cart, checkout and the order. */
export function giftLineLabel(choice: { kind: GiftKind; amountMinor?: number; planName?: string; days?: number | null }): string {
  if (choice.kind === "balance") return `Gift card · ${((choice.amountMinor ?? 0) / 100).toFixed(2)} USD balance`;
  if (choice.kind === "number") return "Gift card · phone number";
  return `Gift card · ${choice.planName ?? "eSIM"}`;
}
