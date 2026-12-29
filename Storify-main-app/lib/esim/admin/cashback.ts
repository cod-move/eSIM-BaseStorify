import "server-only";

import * as z from "zod";
import { connectDB } from "@/lib/db";
import { getEsimSettings } from "@/models/esim-pricing.model";
import { DEFAULT_CASHBACK, MAX_CASHBACK_BP, type CashbackSettings } from "@/lib/esim/wallet/cashback-rules";

/** Cashback for paying with the balance: on/off and the percentage. Shown on Admin → eSIM → Pricing. */

export const CashbackSettingsSchema = z.object({
  enabled: z.boolean(),
  percentBp: z.number().int().min(1).max(MAX_CASHBACK_BP),
});

export async function getCashbackSettings(): Promise<CashbackSettings> {
  await connectDB();
  const stored = (await getEsimSettings()).cashback;
  return { enabled: stored?.enabled ?? DEFAULT_CASHBACK.enabled, percentBp: stored?.percentBp ?? DEFAULT_CASHBACK.percentBp };
}

export async function saveCashbackSettings(next: CashbackSettings) {
  await connectDB();
  const settings = await getEsimSettings();
  const stored = settings.cashback;
  const before: CashbackSettings = { enabled: stored?.enabled ?? false, percentBp: stored?.percentBp ?? DEFAULT_CASHBACK.percentBp };
  // Orders paid before it was switched on earn nothing, however soon the cron looks at them.
  const since = next.enabled ? (before.enabled && stored?.since ? stored.since : new Date()) : null;
  settings.cashback = { enabled: next.enabled, percentBp: next.percentBp, since };
  await settings.save();
  return { before, after: next };
}
