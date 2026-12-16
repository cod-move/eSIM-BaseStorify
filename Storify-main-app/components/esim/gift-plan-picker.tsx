"use client";

import { useMemo, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { ChevronLeft, ChevronRight, Loader2, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useFallbackTranslator } from "@/hooks/use-fallback-translator";
import { cn } from "@/lib/utils";
import { linePriceMinor } from "@/lib/esim/cart/line-attributes";
import type { GiftDestination, GiftPlanOption } from "@/lib/esim/gift-cards/plans";

/**
 * Choosing the plan a gift card holds, in a dialog: first the destination
 * (countries, regions or global, filtered in the browser as the shopper
 * types), then one of its plans; for a day-priced plan the days after. The
 * destination list is fetched once, when the dialog first opens, and the
 * plans one destination at a time, so nothing waits on a search. Used by the
 * shopper's Gift cards page and the admin's "Make gift cards" form, each with
 * its own routes under `baseUrl`. Prices shown are a preview; the server
 * prices the card again.
 */

export interface GiftPlanChoice {
  variantId: string;
  days: number | null;
  label: string;
  priceMinor: number;
}

type Scope = "local" | "regional" | "global";
type Variant = GiftPlanOption["variants"][number];

const fold = (text: string) =>
  text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();

export function GiftPlanPicker({
  baseUrl,
  value,
  onChange,
  formatMinor,
}: {
  /** `/api/esim/me/gift-cards` or `/api/esim/admin/gift-cards`. */
  baseUrl: string;
  value: GiftPlanChoice | null;
  onChange: (value: GiftPlanChoice | null) => void;
  formatMinor: (minor: number) => string;
}) {
  const t = useFallbackTranslator(useTranslations());
  const locale = useLocale();
  const [open, setOpen] = useState(false);
  const [destinations, setDestinations] = useState<GiftDestination[] | null>(null);
  const [loadingList, setLoadingList] = useState(false);
  const [scope, setScope] = useState<Scope>("local");
  const [query, setQuery] = useState("");
  const [destination, setDestination] = useState<GiftDestination | null>(null);
  const [product, setProduct] = useState<GiftPlanOption | null>(null);
  const [loadingPlans, setLoadingPlans] = useState(false);
  const [picked, setPicked] = useState<{ product: GiftPlanOption; variant: Variant } | null>(null);
  const [daysText, setDaysText] = useState("");

  async function openDialog() {
    setOpen(true);
    if (destinations || loadingList) return;
    setLoadingList(true);
    try {
      const response = await fetch(`${baseUrl}/destinations?locale=${encodeURIComponent(locale)}`);
      const json = (await response.json()) as { data?: { destinations?: GiftDestination[] } };
      setDestinations(json.data?.destinations ?? []);
    } catch {
      setDestinations(null);
    } finally {
      setLoadingList(false);
    }
  }

  async function openDestination(entry: GiftDestination) {
    const empty: GiftPlanOption = { productId: "", title: entry.name, image: null, variants: [] };
    setDestination(entry);
    setProduct(null);
    setLoadingPlans(true);
    try {
      const response = await fetch(`${baseUrl}/plans?slug=${encodeURIComponent(entry.slug)}&locale=${encodeURIComponent(locale)}`);
      const json = (await response.json()) as { data?: { products?: GiftPlanOption[] } };
      setProduct(json.data?.products?.[0] ?? empty);
    } catch {
      setProduct(empty);
    } finally {
      setLoadingPlans(false);
    }
  }

  const shown = useMemo(() => {
    const list = destinations ?? [];
    const words = fold(query.trim()).split(/\s+/).filter(Boolean);
    if (!words.length) return list.filter((entry) => entry.scope === scope);
    const rankOf = (entry: GiftDestination) => {
      const names = fold(`${entry.name} ${entry.englishName ?? ""}`);
      const countries = fold(entry.countries.join(" | "));
      if (!words.every((word) => names.includes(word) || countries.includes(word))) return null;
      // Named after the words first; a country before a region, a region before the world.
      return (words.every((word) => names.includes(word)) ? 0 : 10) + (entry.scope === "local" ? 0 : entry.scope === "regional" ? 1 : 2);
    };
    return list
      .map((entry) => ({ entry, rank: rankOf(entry) }))
      .filter((row): row is { entry: GiftDestination; rank: number } => row.rank !== null)
      .sort((a, b) => a.rank - b.rank || a.entry.countries.length - b.entry.countries.length)
      .slice(0, 100)
      .map((row) => row.entry);
  }, [destinations, query, scope]);

  const choose = (chosenProduct: GiftPlanOption, variant: Variant, days: number | null) => {
    setPicked({ product: chosenProduct, variant });
    const chosenDays = variant.perDay ? Math.min(variant.perDay.maxDays, Math.max(variant.perDay.minDays, days ?? variant.perDay.defaultDays)) : null;
    setDaysText(chosenDays ? String(chosenDays) : "");
    onChange({
      variantId: variant.variantId,
      days: chosenDays,
      label: `${chosenProduct.title} · ${variant.name}${chosenDays ? ` · ${t("esim.giftCards.daysCount", "{count} days", { count: chosenDays })}` : ""}`,
      priceMinor: variant.perDay && chosenDays ? linePriceMinor(variant.perDay, chosenDays) : variant.priceMinor,
    });
  };

  const scopes: Array<[Scope, string]> = [
    ["local", t("esim.browse.local", "Countries")],
    ["regional", t("esim.browse.regional", "Regions")],
    ["global", t("esim.browse.global", "Global")],
  ];
  const choosePlan = t("esim.giftCards.choosePlan", "Choose a destination and plan");

  return (
    <div className="space-y-3">
      {value ? (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-muted/30 p-2 text-sm">
          <span className="flex-1">
            {value.label} · <span className="font-semibold">{formatMinor(value.priceMinor)}</span>
          </span>
          <Button type="button" size="sm" variant="outline" onClick={() => void openDialog()}>
            {t("esim.giftCards.changePlan", "Change plan")}
          </Button>
        </div>
      ) : (
        <Button type="button" variant="outline" className="w-full justify-between" onClick={() => void openDialog()}>
          {choosePlan}
          <ChevronRight className="h-4 w-4" />
        </Button>
      )}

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

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="flex max-h-[85vh] flex-col gap-3 sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              {destination ? (
                <button
                  type="button"
                  aria-label={t("esim.giftCards.back", "Back")}
                  onClick={() => setDestination(null)}
                  className="rounded-md p-1 hover:bg-muted"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
              ) : null}
              {destination ? `${destination.emoji ?? ""} ${destination.name}`.trim() : choosePlan}
            </DialogTitle>
          </DialogHeader>

          {destination ? (
            <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto">
              {loadingPlans ? (
                <Loader2 className="mx-auto my-6 h-5 w-5 animate-spin text-muted-foreground" />
              ) : product && product.variants.length ? (
                product.variants.map((variant) => (
                  <button
                    key={variant.variantId}
                    type="button"
                    onClick={() => {
                      choose(product, variant, null);
                      setOpen(false);
                    }}
                    className={cn(
                      "flex w-full items-center gap-2 rounded-md border px-3 py-2 text-left text-sm",
                      value?.variantId === variant.variantId ? "border-primary bg-primary/10 font-medium" : "hover:border-foreground/40",
                    )}
                  >
                    <span className="flex-1">{variant.name}</span>
                    <span className="text-muted-foreground">
                      {variant.perDay
                        ? t("esim.giftCards.perDay", "{price}/day", { price: formatMinor(variant.perDay.priceMinor) })
                        : formatMinor(variant.priceMinor)}
                    </span>
                  </button>
                ))
              ) : (
                <p className="py-6 text-center text-sm text-muted-foreground">{t("esim.giftCards.noPlans", "No plans found.")}</p>
              )}
            </div>
          ) : (
            <>
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder={t("esim.topup.areaSearch", "Search a country or region")}
                  className="pl-9"
                />
              </div>
              {query.trim() ? null : (
                <div className="flex gap-1.5">
                  {scopes.map(([entry, label]) => (
                    <Button key={entry} type="button" size="sm" variant={scope === entry ? "default" : "outline"} onClick={() => setScope(entry)}>
                      {label}
                    </Button>
                  ))}
                </div>
              )}
              <div className="min-h-0 flex-1 overflow-y-auto">
                {loadingList ? (
                  <Loader2 className="mx-auto my-6 h-5 w-5 animate-spin text-muted-foreground" />
                ) : shown.length ? (
                  <div className="divide-y rounded-md border">
                    {shown.map((entry) => (
                      <button
                        key={entry.slug}
                        type="button"
                        onClick={() => void openDestination(entry)}
                        className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-muted"
                      >
                        <span className="w-6 text-center">{entry.emoji ?? "🌐"}</span>
                        <span className="flex-1">{entry.name}</span>
                        <ChevronRight className="h-4 w-4 text-muted-foreground" />
                      </button>
                    ))}
                  </div>
                ) : (
                  <p className="py-6 text-center text-sm text-muted-foreground">{t("esim.giftCards.noPlans", "No plans found.")}</p>
                )}
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
