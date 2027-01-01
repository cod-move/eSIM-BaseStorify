"use client";

import { useMemo, useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { ChevronLeft, ChevronRight, ExternalLink, Loader2, Phone, Search, ShieldAlert, Sparkles } from "lucide-react";
import Link from "@/components/language/link";
import { Checkbox } from "@/components/ui/checkbox";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toast } from "@/components/ui/toast-notification";
import { useCart } from "@/hooks/use-cart";
import { usePathname, useRouter } from "@/hooks/use-locale-navigation";
import { useFallbackTranslator } from "@/hooks/use-fallback-translator";
import { useSession } from "@/lib/auth/auth-client";
import { buildLoginUrl, currentBrowserPath } from "@/lib/auth/return-path";
import { useCurrency } from "@/providers/currency-provider";
import { cn } from "@/lib/utils";
import { cardUsdMinor, formatAmount, numberLineLabel, rechargeProblem } from "@/lib/esim/numbers/line";
import type { NumberShop, PremiumFilter, ShopNumber, ShopNumberFilters, ShopPacket } from "@/lib/esim/numbers/storefront";
import { packetVolume } from "@/lib/esim/numbers/packet-groups";

/**
 * The numbers page (NUM-03): filter by country code, digits and premium,
 * pick a number, add a first recharge (in the card's own currency) and a data
 * package, then straight to checkout. The query string is the list's state.
 * Buying needs an account: a guest is sent to sign in and comes back here.
 * The cart prices the line again on the server; the number is held only once
 * the shopper starts paying (NUM-04).
 */

const PREMIUM: PremiumFilter[] = ["all", "standard", "premium"];

export function NumberPicker({ shop, filters, locale }: { shop: NumberShop; filters: ShopNumberFilters; locale: string }) {
  const t = useFallbackTranslator(useTranslations());
  const router = useRouter();
  const pathname = usePathname();
  const [isPending, startTransition] = useTransition();
  const [digits, setDigits] = useState(filters.digits ?? "");
  const [chosen, setChosen] = useState<ShopNumber | null>(null);
  // A guest sees the first page; "Next" asks them to sign in (the server serves page 1 to guests anyway).
  const { data: viewer, isPending: sessionLoading } = useSession();
  const guest = !sessionLoading && !viewer;
  const [signInForMore, setSignInForMore] = useState(false);

  function go(next: Partial<ShopNumberFilters>) {
    const merged = { ...filters, ...next };
    const query = new URLSearchParams();
    if (merged.dialCode) query.set("code", merged.dialCode);
    if (merged.digits?.trim()) query.set("digits", merged.digits.trim());
    if (merged.premium && merged.premium !== "all") query.set("premium", merged.premium);
    if (merged.page && merged.page > 1) query.set("page", String(merged.page));
    startTransition(() => router.push(query.size ? `${pathname}?${query}` : pathname, { scroll: false }));
  }

  const premiumLabel = (value: PremiumFilter) =>
    ({
      all: t("esim.numbers.all", "All numbers"),
      standard: t("esim.numbers.standard", "Standard"),
      premium: t("esim.numbers.premium", "Memorable"),
    })[value];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2">
        <Select value={filters.dialCode ?? "any"} onValueChange={(value) => go({ dialCode: value === "any" ? undefined : value, page: 1 })}>
          <SelectTrigger className="w-48" aria-label={t("esim.numbers.countryCode", "Country code")}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="any">{t("esim.numbers.anyCode", "Every country code")}</SelectItem>
            {shop.dialCodes.map((entry) => (
              <SelectItem key={entry.code} value={entry.code}>
                +{entry.code}
                {entry.country ? ` ${entry.country}` : ""} ({entry.count})
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <form
          className="relative min-w-56 flex-1 sm:max-w-xs"
          onSubmit={(event) => {
            event.preventDefault();
            go({ digits, page: 1 });
          }}
        >
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={digits}
            inputMode="numeric"
            onChange={(event) => setDigits(event.target.value.replace(/[^\d]/g, "").slice(0, 12))}
            placeholder={t("esim.numbers.digits", "Digits in the number, e.g. 888")}
            className="pl-9"
            aria-label={t("esim.numbers.digits", "Digits in the number, e.g. 888")}
          />
        </form>
        <div className="flex gap-1 rounded-full border p-1">
          {PREMIUM.map((value) => (
            <Button
              key={value}
              size="sm"
              variant={(filters.premium ?? "all") === value ? "default" : "ghost"}
              className="rounded-full"
              onClick={() => go({ premium: value, page: 1 })}
            >
              {premiumLabel(value)}
            </Button>
          ))}
        </div>
        {isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
      </div>

      {shop.rows.length ? (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {shop.rows.map((row) => (
            <button
              key={row.id}
              type="button"
              onClick={() => setChosen(row)}
              className="group flex flex-col gap-2 rounded-xl border bg-card p-4 text-left transition hover:border-primary hover:shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs text-muted-foreground">
                  +{row.dialCode}
                  {row.country ? ` · ${row.country}` : ""}
                </span>
                {row.premiumMinor ? (
                  <Badge variant="secondary" className="gap-1">
                    <Sparkles className="h-3 w-3" /> {t("esim.numbers.premium", "Memorable")}
                  </Badge>
                ) : null}
              </div>
              <div className="font-mono text-lg font-semibold tracking-wide">{groupDigits(row.nationalNumber)}</div>
              <div className="flex items-baseline gap-2 text-sm">
                <span className="font-medium text-primary">{formatAmount(row.priceMinor + row.premiumMinor, shop.recharge.currency)}</span>
                {row.listPriceMinor !== undefined ? (
                  <s className="text-xs text-muted-foreground">{formatAmount(row.listPriceMinor + row.premiumMinor, shop.recharge.currency)}</s>
                ) : null}
              </div>
            </button>
          ))}
        </div>
      ) : (
        <div className="rounded-xl border border-dashed p-10 text-center text-sm text-muted-foreground">
          {shop.product
            ? t("esim.numbers.none", "No numbers match. Try another country code or fewer digits.")
            : t("esim.numbers.soon", "Numbers are not on sale yet.")}
        </div>
      )}

      {signInForMore ? (
        <div className="mt-4 flex flex-wrap items-center justify-center gap-3 rounded-lg border bg-muted/40 p-4 text-sm">
          <span>{t("esim.numbers.signInForMore", "Sign in to see more numbers.")}</span>
          <Button size="sm" onClick={() => router.push(buildLoginUrl(locale, currentBrowserPath()))}>
            {t("esim.numbers.signIn", "Sign in")}
          </Button>
        </div>
      ) : null}
      {shop.pages > 1 ? (
        <div className="flex items-center justify-center gap-2 text-sm">
          <Button size="icon" variant="outline" disabled={shop.page <= 1} onClick={() => go({ page: shop.page - 1 })} aria-label={t("esim.numbers.previous", "Previous")}>
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <span className="text-muted-foreground">
            {t("esim.numbers.pageOf", "Page {page} of {pages}", { page: shop.page, pages: shop.pages })}
          </span>
          <Button size="icon" variant="outline" disabled={shop.page >= shop.pages} onClick={() => (guest ? setSignInForMore(true) : go({ page: shop.page + 1 }))} aria-label={t("esim.numbers.next", "Next")}>
            <ChevronRight className="h-4 w-4" />
          </Button>
        </div>
      ) : null}

      <NumberDialog shop={shop} number={chosen} locale={locale} onClose={() => setChosen(null)} />
    </div>
  );
}

/** "55501234" → "5550 1234": easier to read and to judge a memorable number. */
function groupDigits(digits: string) {
  return digits.replace(/(\d{3,4})(?=(\d{4})+$)/g, "$1 ");
}

function volumeLabel(packet: ShopPacket, unlimited: string) {
  if (packet.volumeMb === null) return unlimited;
  return packetVolume(packet.volumeMb) ?? unlimited;
}

/** What a buyer must read first, in order (the keys under esim.numbers, and the English). */
const RISK_ITEMS: Array<[string, string]> = [
  ["risk1", "Because of the war and EU sanctions, this eSIM does not work in Russia or Iran. Do not buy it for use there."],
  ["risk9", "Calls are not supported in mainland China. Mobile data and full text messaging work there (texts to and from +86 numbers may not arrive)."],
  ["risk2", "Text messages and one-time codes from third parties (banks, apps, social networks) are not guaranteed; some codes may never be sent to +372 numbers at all."],
  ["risk3", "Failed verification codes are not refunded. A third party refusing to send to your number is not a reason for a refund."],
  ["risk4", "Emergency calls are not guaranteed. Do not rely on this eSIM as your only way to reach emergency services; keep another local means of communication."],
  ["risk5", "Sign-up checks by Google, Telegram, WhatsApp and others are outside our control; failures they cause are not refunded."],
  ["risk6", "Call forwarding can send calls to a number in any country; forwarded calls are charged to the number's credit."],
  ["risk7", "Some devices and services (including iMessage and FaceTime) may send activation texts automatically when the eSIM is installed or turned on. These are charged as standard outgoing texts; to avoid them, turn off outgoing texts in the line settings before installing."],
  ["risk8", "To keep the number, it needs at least one qualifying activity (data, text, call or recharge) every 365 days; otherwise the number may be reclaimed."],
];

function NumberDialog({ shop, number, locale, onClose }: { shop: NumberShop; number: ShopNumber | null; locale: string; onClose: () => void }) {
  const t = useFallbackTranslator(useTranslations());
  const router = useRouter();
  const { addItem } = useCart();
  const { formatPrice } = useCurrency();
  const { data: session } = useSession();
  const [recharge, setRecharge] = useState(shop.recharge.presetMinor);
  const [custom, setCustom] = useState("");
  const [packet, setPacket] = useState<string>("none");
  const [busy, setBusy] = useState(false);
  // The service and account risks are read and accepted before anything else.
  const [accepted, setAccepted] = useState(false);
  const [ticked, setTicked] = useState(false);
  const { currency, usdPerUnit } = shop.recharge;

  const rechargeMinor = custom ? Number(custom) * 100 : recharge;
  const problem = rechargeProblem(rechargeMinor, shop.recharge.minMinor);
  const chosenPacket = shop.packets.find((entry) => entry.id === packet) ?? null;
  // Every price here is in the card currency; checkout charges each part in USD (usdPerUnit carries the FX buffer).
  const credit = problem ? 0 : rechargeMinor;
  const totalMinor = number ? number.priceMinor + number.premiumMinor + credit + (chosenPacket?.priceMinor ?? 0) : 0;
  const totalUsdMinor = number && usdPerUnit
    ? cardUsdMinor(number.priceMinor + number.premiumMinor, usdPerUnit) + cardUsdMinor(credit, usdPerUnit) + cardUsdMinor(chosenPacket?.priceMinor ?? 0, usdPerUnit)
    : 0;
  const rechargeUnpriced = !usdPerUnit;
  const label = useMemo(
    () =>
      number
        ? numberLineLabel({ dialCode: number.dialCode, nationalNumber: number.nationalNumber, recharge: rechargeMinor, rechargeCurrency: currency, packetName: chosenPacket?.name })
        : "",
    [number, rechargeMinor, currency, chosenPacket],
  );

  async function buy() {
    if (!number || !shop.product || problem || rechargeUnpriced) return;
    if (!session?.user) {
      toast.info(t("esim.numbers.signIn", "Sign in to buy a number; you will come back here."));
      window.location.assign(buildLoginUrl(locale, currentBrowserPath()));
      return;
    }
    setBusy(true);
    try {
      await addItem({
        productId: shop.product.productId,
        variantId: shop.product.variantId,
        quantity: 1,
        price: totalUsdMinor / 100,
        name: label,
        lineAttributes: { number: { id: number.id, recharge: rechargeMinor, ...(chosenPacket ? { packet: chosenPacket.id } : {}) } },
      });
      router.push("/checkout");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("esim.selector.addFailed", "Could not add to cart"));
      setBusy(false);
    }
  }

  return (
    <Dialog
      open={number !== null}
      onOpenChange={(open) => {
        if (!open) {
          onClose();
          setBusy(false);
          setAccepted(false);
          setTicked(false);
        }
      }}
    >
      <DialogContent className="max-h-[90vh] max-w-lg overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 font-mono text-xl">
            <Phone className="h-5 w-5 text-primary" />
            {number ? `+${number.dialCode} ${groupDigits(number.nationalNumber)}` : ""}
          </DialogTitle>
          <DialogDescription>
            {t("esim.numbers.holdHint", "The number is held for you for 10 minutes once you start paying. Install details are in your account after payment.")}
          </DialogDescription>
        </DialogHeader>

        {number && !accepted ? (
          <div className="space-y-4">
            <div className="flex items-center gap-2 text-base font-semibold">
              <ShieldAlert className="h-5 w-5 text-amber-600" />
              {t("esim.numbers.riskTitle", "Before you buy — service and account risks")}
            </div>
            <ul className="list-disc space-y-2 ps-5 text-sm text-muted-foreground">
              {RISK_ITEMS.map(([key, fallback]) => (
                <li key={key}>{t(`esim.numbers.${key}`, fallback)}</li>
              ))}
              <li>
                <Link
                  href="/esim/numbers/rates"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 font-medium text-primary hover:underline"
                >
                  {t("esim.numbers.riskRates", "See rates and available features by country")}
                  <ExternalLink className="h-3.5 w-3.5 shrink-0 opacity-70" aria-hidden />
                </Link>
              </li>
            </ul>
            <label className="flex items-start gap-2 text-sm font-medium">
              <Checkbox checked={ticked} onCheckedChange={(value) => setTicked(value === true)} className="mt-0.5" />
              <span>{t("esim.numbers.riskAgree", "I have read and accept these risks")}</span>
            </label>
            <div className="flex flex-col gap-2 sm:flex-row sm:justify-end">
              <Button variant="outline" onClick={onClose}>
                {t("common.cancel", "Cancel")}
              </Button>
              <Button disabled={!ticked} onClick={() => setAccepted(true)}>
                {t("esim.numbers.riskContinue", "Continue")}
              </Button>
            </div>
          </div>
        ) : number ? (
          <div className="space-y-5">
            <fieldset className="space-y-2">
              <legend className="text-sm font-semibold">{t("esim.numbers.rechargeTitle", "First credit on the number")}</legend>
              <div className="flex flex-wrap gap-2">
                {shop.recharge.suggestions.map((amount) => (
                  <Button
                    key={amount}
                    type="button"
                    size="sm"
                    variant={!custom && recharge === amount ? "default" : "outline"}
                    onClick={() => {
                      setCustom("");
                      setRecharge(amount);
                    }}
                  >
                    {formatAmount(amount, currency)}
                  </Button>
                ))}
                <Input
                  className="w-28"
                  inputMode="numeric"
                  value={custom}
                  placeholder={t("esim.numbers.otherAmount", "Other")}
                  aria-label={t("esim.numbers.otherAmount", "Other")}
                  onChange={(event) => setCustom(event.target.value.replace(/\D/g, "").slice(0, 3))}
                />
              </div>
              <p className={cn("text-xs", problem || rechargeUnpriced ? "text-destructive" : "text-muted-foreground")}>
                {!problem && rechargeUnpriced
                  ? t("esim.numbers.creditUnpriced", "Credit cannot be priced right now; please try again later.")
                  : t("esim.numbers.rechargeAmounts", "Whole amounts from {min} to {max}.", {
                      min: formatAmount(shop.recharge.minMinor, currency),
                      max: formatAmount(shop.recharge.maxMinor, currency),
                    })}
              </p>
            </fieldset>

            {shop.packets.length ? (
              <div className="space-y-2">
                <Label htmlFor="number-packet" className="text-sm font-semibold">
                  {t("esim.numbers.packetTitle", "Data package")}
                </Label>
                <Select value={packet} onValueChange={setPacket}>
                  <SelectTrigger id="number-packet">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">{t("esim.numbers.noPacket", "No data package")}</SelectItem>
                    {shop.packets.map((entry) => (
                      <SelectItem key={entry.id} value={entry.id}>
                        {entry.name} · {volumeLabel(entry, t("esim.numbers.unlimited", "Unlimited"))} ·{" "}
                        {t("esim.numbers.days", "{days} days", { days: entry.validityDays })} · {formatAmount(entry.priceMinor, currency)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {chosenPacket?.countryCodes.length ? (
                  <p className="text-xs text-muted-foreground">
                    {t("esim.numbers.packetCountries", "Works in: {countries}", { countries: chosenPacket.countryCodes.join(", ") })}
                  </p>
                ) : null}
              </div>
            ) : null}

            <dl className="space-y-1 rounded-lg bg-muted/50 p-3 text-sm">
              <Row
                label={t("esim.numbers.numberPrice", "Number")}
                value={formatAmount(number.priceMinor, currency)}
                was={number.listPriceMinor !== undefined ? formatAmount(number.listPriceMinor, currency) : undefined}
              />
              {number.premiumMinor ? <Row label={t("esim.numbers.premiumFee", "Memorable number")} value={formatAmount(number.premiumMinor, currency)} /> : null}
              {credit ? <Row label={t("esim.numbers.creditLine", "Credit on the number")} value={formatAmount(credit, currency)} /> : null}
              {chosenPacket ? <Row label={chosenPacket.name} value={formatAmount(chosenPacket.priceMinor, currency)} /> : null}
              <div className="flex justify-between border-t pt-2 font-semibold">
                <dt>{t("esim.numbers.total", "Total")}</dt>
                <dd>{formatAmount(totalMinor, currency)}</dd>
              </div>
              {totalUsdMinor && currency.toUpperCase() !== "USD" ? (
                <div className="text-xs text-muted-foreground">
                  {t("esim.numbers.chargedAtRate", "At the current exchange rate {amount} = {price}, so you pay {price} at checkout.", { amount: formatAmount(totalMinor, currency), price: formatPrice(totalUsdMinor / 100) })}
                </div>
              ) : null}
            </dl>
          </div>
        ) : null}

        {/* While the risks are being read, their own Cancel / Continue are the only way on. */}
        {number && !accepted ? null : (
          <DialogFooter className="flex-col gap-2 sm:flex-col">
            {!shop.product ? (
              <p className="text-center text-xs text-destructive">{t("esim.numbers.notReady", "Numbers cannot be bought right now. Please try again later or contact us.")}</p>
            ) : null}
            <Button className="w-full" size="lg" disabled={busy || !shop.product || Boolean(problem) || rechargeUnpriced} onClick={buy}>
              {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
              {session?.user ? t("esim.numbers.buy", "Buy this number") : t("esim.numbers.signInToBuy", "Sign in to buy")}
            </Button>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}

function Row({ label, value, was }: { label: string; value: string; was?: string }) {
  return (
    <div className="flex justify-between gap-3">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="tabular-nums">
        {was ? <s className="mr-2 text-xs text-muted-foreground">{was}</s> : null}
        {value}
      </dd>
    </div>
  );
}
