"use client";

import { useEffect, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Loader2, Search } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useFallbackTranslator } from "@/hooks/use-fallback-translator";
import { cn } from "@/lib/utils";
import { linePriceMinor } from "@/lib/esim/cart/line-attributes";
import type { GiftPlanOption } from "@/lib/esim/gift-cards/plans";

/**
 * Choosing the plan a gift card holds: type a destination ("Japan"), pick a
 * plan, and for a day-priced plan the days. Used by the shopper's Gift cards
 * page and the admin's "Make gift cards" form, each with its own search
 * route. Prices shown are a preview; the server prices the card again.
 */

/** Two letters, or one character of a script without spaces ("日"). */
const searchable = (words: string) => words.length >= 2 || /[^\u0000-\u024f]/.test(words);

export interface GiftPlanChoice {
  variantId: string;
  days: number | null;
  label: string;
  priceMinor: number;
}

export function GiftPlanPicker({
  searchUrl,
  value,
  onChange,
  formatMinor,
}: {
  searchUrl: string;
  value: GiftPlanChoice | null;
  onChange: (value: GiftPlanChoice | null) => void;
  formatMinor: (minor: number) => string;
}) {
  const t = useFallbackTranslator(useTranslations());
  const locale = useLocale();
  const [query, setQuery] = useState("");
  const [products, setProducts] = useState<GiftPlanOption[]>([]);
  const [loading, setLoading] = useState(false);
  const [picked, setPicked] = useState<{ product: GiftPlanOption; variant: GiftPlanOption["variants"][number] } | null>(null);
  const [daysText, setDaysText] = useState("");

  useEffect(() => {
    const words = query.trim();
    if (!searchable(words)) return;
    let live = true;
    const timer = setTimeout(async () => {
      setLoading(true);
      try {
        const response = await fetch(`${searchUrl}?q=${encodeURIComponent(words)}&locale=${encodeURIComponent(locale)}`);
        const json = (await response.json()) as { data?: { products?: GiftPlanOption[] } };
        if (live) setProducts(json.data?.products ?? []);
      } catch {
        if (live) setProducts([]);
      } finally {
        if (live) setLoading(false);
      }
    }, 300);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [query, searchUrl, locale]);

  const choose = (product: GiftPlanOption, variant: GiftPlanOption["variants"][number], days: number | null) => {
    setPicked({ product, variant });
    const chosenDays = variant.perDay ? Math.min(variant.perDay.maxDays, Math.max(variant.perDay.minDays, days ?? variant.perDay.defaultDays)) : null;
    setDaysText(chosenDays ? String(chosenDays) : "");
    onChange({
      variantId: variant.variantId,
      days: chosenDays,
      label: `${product.title} · ${variant.name}${chosenDays ? ` · ${t("esim.giftCards.daysCount", "{count} days", { count: chosenDays })}` : ""}`,
      priceMinor: variant.perDay && chosenDays ? linePriceMinor(variant.perDay, chosenDays) : variant.priceMinor,
    });
  };

  return (
    <div className="space-y-3">
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={t("esim.giftCards.searchPlan", "Search a destination, e.g. Japan")}
          className="pl-9"
        />
        {loading ? <Loader2 className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-muted-foreground" /> : null}
      </div>
      {searchable(query.trim()) && !loading && !products.length ? (
        <p className="text-sm text-muted-foreground">{t("esim.giftCards.noPlans", "No plans found.")}</p>
      ) : null}
      {products.length ? (
        <div className="max-h-72 space-y-3 overflow-y-auto rounded-lg border p-2">
          {products.map((product) => (
            <div key={product.productId} className="space-y-1">
              <p className="px-1 text-sm font-medium">{product.title}</p>
              <div className="flex flex-wrap gap-1.5">
                {product.variants.map((variant) => {
                  const selected = value?.variantId === variant.variantId;
                  return (
                    <button
                      key={variant.variantId}
                      type="button"
                      onClick={() => choose(product, variant, null)}
                      className={cn(
                        "rounded-md border px-2 py-1 text-left text-xs",
                        selected ? "border-primary bg-primary/10 font-medium" : "hover:border-foreground/40",
                      )}
                    >
                      <span>{variant.name}</span>
                      <span className="ms-1 text-muted-foreground">
                        {variant.perDay
                          ? t("esim.giftCards.perDay", "{price}/day", { price: formatMinor(variant.perDay.priceMinor) })
                          : formatMinor(variant.priceMinor)}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      ) : null}
      {picked?.variant.perDay && value?.variantId === picked.variant.variantId ? (
        <div className="max-w-xs space-y-1.5">
          <Label htmlFor="gift-plan-days">{t("esim.giftCards.days", "Days")}</Label>
          <Input
            id="gift-plan-days"
            type="number"
            min={picked.variant.perDay.minDays}
            max={picked.variant.perDay.maxDays}
            value={daysText}
            onChange={(event) => setDaysText(event.target.value)}
            onBlur={() => choose(picked.product, picked.variant, Number(daysText) || null)}
          />
          <p className="text-xs text-muted-foreground">
            {t("esim.giftCards.daysRange", "Between {min} and {max} days", { min: picked.variant.perDay.minDays, max: picked.variant.perDay.maxDays })}
          </p>
        </div>
      ) : null}
      {value ? (
        <p className="rounded-lg border bg-muted/30 p-2 text-sm">
          {value.label} · <span className="font-semibold">{formatMinor(value.priceMinor)}</span>
        </p>
      ) : null}
    </div>
  );
}
