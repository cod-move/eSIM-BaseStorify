"use client";

import { useLocale, useTranslations } from "next-intl";
import { BadgePercent } from "lucide-react";
import { useFallbackTranslator } from "@/hooks/use-fallback-translator";
import { cn } from "@/lib/utils";

/**
 * "Pay for eSIMs with balance, get 5% back": the balance cashback offer, wherever the
 * balance is shown. `percent` is null while there is no offer, and then
 * nothing is shown. `inline` is the small one for a payment method's row; the
 * other is a line of its own on a page.
 */
export function CashbackTip({ percent, inline = false }: { percent: number | null; inline?: boolean }) {
  const t = useFallbackTranslator(useTranslations());
  const locale = useLocale();
  if (!percent) return null;
  const formatted = new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 2 }).format(percent / 100);
  return (
    <span
      className={cn(
        "flex w-fit items-center gap-1 font-medium text-emerald-700 dark:text-emerald-400",
        inline ? "text-xs" : "gap-2 rounded-lg border border-emerald-600/30 bg-emerald-500/10 px-3 py-2 text-sm",
      )}
    >
      <BadgePercent className={cn("shrink-0", inline ? "h-3.5 w-3.5" : "h-4 w-4")} aria-hidden />
      {t("esim.wallet.cashbackTip", "Pay for eSIMs with balance, get {percent} back", { percent: formatted })}
    </span>
  );
}
