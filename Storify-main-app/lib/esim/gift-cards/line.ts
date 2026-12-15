import "server-only";

import { getEsimSettings } from "@/models/esim-pricing.model";
import { balanceProblem, giftCardSettingsOf, giftChoiceFrom, giftLineLabel, type GiftCardChoice, type GiftCardSettings } from "@/lib/esim/gift-cards/rules";
import { giftPlanOf, type GiftPlan } from "@/lib/esim/gift-cards/plans";
import { giftNumberLine } from "@/lib/esim/gift-cards/numbers";
import type { NumberLineSnapshot } from "@/lib/esim/numbers/line";

/**
 * A shopper's gift card as a cart line (patch P10, through lib/esim/cart):
 * `lineAttributes.giftCard` asks for a kind; the server settles it to what
 * the card will give, priced now, and names the line. The order keeps the
 * settled line, and the paid order makes the card from it
 * (lib/esim/gift-cards/service.ts).
 *
 * A balance card's line also carries `wallet` (its amount) and `walletFee: 0`:
 * the money is the shopper's to spend later, so the ledger books it as owed
 * rather than earned and no referral commission is paid on it — exactly as
 * for a wallet top-up (lib/esim/wallet/booking.ts, patch P19). It is not a
 * wallet top-up line: only the wallet product's lines are credited to the
 * buyer.
 */

export interface GiftCardLineSnapshot {
  kind: GiftCardChoice["kind"];
  message?: string;
  /** Balance: the amount, USD cents. */
  amount?: number;
  plan?: GiftPlan;
  number?: NumberLineSnapshot;
}

export interface GiftCardCartLine {
  lineAttributes: { giftCard: GiftCardLineSnapshot; label: string; wallet?: number; walletFee?: number };
  priceMinor: number;
  label: string;
}

export async function giftCardSettings(): Promise<GiftCardSettings> {
  return giftCardSettingsOf((await getEsimSettings()).giftCards ?? null);
}

/** The settled line, or why it cannot be bought. `reserve`: checkout, which holds a number card's number. */
export async function giftCardLine(
  choice: GiftCardChoice | undefined,
  userId: string | undefined,
  options: { reserve?: boolean } = {},
): Promise<GiftCardCartLine | string> {
  if (!userId) return "Sign in to buy a gift card";
  const settings = await giftCardSettings();
  if (!settings.enabled) return "Gift cards are not on sale at the moment";
  if (!choice) return "Choose what the gift card gives";
  if (!settings.kinds.includes(choice.kind)) return "This kind of gift card is not on sale at the moment";
  const message = choice.message ? { message: choice.message } : {};

  if (choice.kind === "balance") {
    const problem = balanceProblem(choice.amount, settings);
    if (problem) return problem;
    const label = giftLineLabel({ kind: "balance", amountMinor: choice.amount });
    return {
      lineAttributes: { giftCard: { kind: "balance", amount: choice.amount, ...message }, label, wallet: choice.amount, walletFee: 0 },
      priceMinor: choice.amount,
      label,
    };
  }
  if (choice.kind === "plan") {
    const plan = await giftPlanOf(choice.variantId, choice.days ?? null);
    if (typeof plan === "string") return plan;
    const label = giftLineLabel({ kind: "plan", planName: `${plan.title} · ${plan.variantName}` });
    return { lineAttributes: { giftCard: { kind: "plan", plan, ...message }, label }, priceMinor: plan.priceMinor, label };
  }
  const number = await giftNumberLine(userId, choice.numberId, options);
  if (typeof number === "string") return number;
  const label = giftLineLabel({ kind: "number" });
  return { lineAttributes: { giftCard: { kind: "number", number: number.line, ...message }, label }, priceMinor: number.priceMinor, label };
}

/** What a line asks for, from a request's choice or a line settled earlier (re-pricing at checkout). */
export function giftChoiceOf(value: unknown): GiftCardChoice | undefined {
  try {
    return giftChoiceFrom(value);
  } catch {
    return undefined;
  }
}

/** The settled snapshot a stored line carries, when it is one. */
export function giftSnapshotOf(attributes: unknown): GiftCardLineSnapshot | null {
  if (!attributes || typeof attributes !== "object") return null;
  const gift = (attributes as { giftCard?: unknown }).giftCard;
  if (!gift || typeof gift !== "object") return null;
  const kind = (gift as GiftCardLineSnapshot).kind;
  return kind === "balance" || kind === "plan" || kind === "number" ? (gift as GiftCardLineSnapshot) : null;
}
