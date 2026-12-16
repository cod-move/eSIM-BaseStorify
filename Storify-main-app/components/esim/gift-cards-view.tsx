"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { CheckCircle2, Copy, Eye, Gift, Loader2 } from "lucide-react";
import Link from "@/components/language/link";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/components/ui/toast-notification";
import { useConfirmation } from "@/components/ui/confirmation-dialog";
import { useCart } from "@/hooks/use-cart";
import { useRouter } from "@/hooks/use-locale-navigation";
import { useFallbackTranslator } from "@/hooks/use-fallback-translator";
import { useCurrency } from "@/providers/currency-provider";
import { apiClient } from "@/lib/api/client";
import { cn } from "@/lib/utils";
import { GiftPlanPicker, type GiftPlanChoice } from "@/components/esim/gift-plan-picker";
import type { GiftCardsPage } from "@/lib/esim/gift-cards/shopper";
import type { GiftCardRow } from "@/lib/esim/gift-cards/service";
import type { GiftKind } from "@/lib/esim/gift-cards/rules";

/**
 * My eSIMs → Gift cards: redeem a code (see what it gives first), buy a card
 * for someone (balance, a plan or a phone number, paid at checkout on its
 * own), and the cards bought — show the code to pass on, or cancel one nobody
 * has redeemed (the money goes back to the balance).
 */

type Checked = { kind: GiftKind; title: string; amountMinor: number; message: string | null; expiresAt: string };
type Redeemed = { kind: GiftKind; title: string; amountMinor: number; orderId: string | null; orderNumber: string | null };

const PRESETS = [1000, 2000, 5000, 10_000];

export function GiftCardsView({ data }: { data: GiftCardsPage }) {
  const t = useFallbackTranslator(useTranslations());
  const { formatPrice } = useCurrency();
  const formatMinor = (minor: number) => formatPrice(minor / 100);

  return (
    <div className="space-y-6">
      <RedeemCard formatMinor={formatMinor} />
      {data.shop.enabled && data.shop.kinds.length ? <BuyCard shop={data.shop} formatMinor={formatMinor} /> : null}
      <section className="space-y-3">
        <h2 className="text-lg font-semibold">{t("esim.giftCards.bought", "Gift cards you bought")}</h2>
        {data.bought.length ? (
          <div className="grid gap-3 sm:grid-cols-2">
            {data.bought.map((card) => (
              <BoughtCard key={card.id} card={card} formatMinor={formatMinor} />
            ))}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">{t("esim.giftCards.noneBought", "You have not bought any gift cards yet.")}</p>
        )}
      </section>
      {data.redeemed.length ? (
        <section className="space-y-3">
          <h2 className="text-lg font-semibold">{t("esim.giftCards.redeemedTitle", "Gift cards you redeemed")}</h2>
          <div className="divide-y rounded-lg border">
            {data.redeemed.map((card) => (
              <div key={card.id} className="flex flex-wrap items-center justify-between gap-2 p-3 text-sm">
                <span>
                  <span className="font-mono text-muted-foreground">····{card.last4}</span> · {card.title}
                </span>
                <span className="text-muted-foreground">
                  {card.redeemedAt ? new Date(card.redeemedAt).toLocaleDateString() : ""}
                  {card.redeemOrder ? (
                    <Link href={`/account/orders/${card.redeemOrder.id}`} className="ms-2 text-primary hover:underline">
                      {card.redeemOrder.orderNumber}
                    </Link>
                  ) : null}
                </span>
              </div>
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}

function RedeemCard({ formatMinor }: { formatMinor: (minor: number) => string }) {
  const t = useFallbackTranslator(useTranslations());
  const router = useRouter();
  const [code, setCode] = useState("");
  const [checked, setChecked] = useState<Checked | null>(null);
  const [done, setDone] = useState<Redeemed | null>(null);
  const [busy, setBusy] = useState(false);

  async function check() {
    setBusy(true);
    try {
      setChecked(await apiClient.post<Checked>("/api/esim/me/gift-cards/check", { code }));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }

  async function redeem() {
    setBusy(true);
    try {
      const result = await apiClient.post<Redeemed>("/api/esim/me/gift-cards/redeem", { code });
      setDone(result);
      setChecked(null);
      setCode("");
      router.refresh();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{t("esim.giftCards.redeem", "Redeem a gift card")}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <form
          className="flex flex-wrap gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (code.trim()) void check();
          }}
        >
          <Input
            value={code}
            onChange={(event) => {
              setCode(event.target.value.toUpperCase());
              setChecked(null);
              setDone(null);
            }}
            placeholder="XXXX-XXXX-XXXX-XXXX"
            autoComplete="off"
            className="max-w-xs font-mono tracking-wider"
            aria-label={t("esim.giftCards.code", "Gift card code")}
          />
          <Button type="submit" variant="outline" disabled={!code.trim() || busy}>
            {busy && !checked ? <Loader2 className="me-2 h-4 w-4 animate-spin" /> : null}
            {t("esim.giftCards.check", "Check")}
          </Button>
        </form>
        {checked ? (
          <div className="space-y-2 rounded-lg border bg-muted/30 p-3 text-sm">
            <p className="font-medium">
              <Gift className="me-1 inline h-4 w-4 text-primary" />
              {checked.kind === "balance"
                ? t("esim.giftCards.givesBalance", "{amount} on your balance", { amount: formatMinor(checked.amountMinor) })
                : checked.title}
            </p>
            {checked.message ? <p className="italic text-muted-foreground">“{checked.message}”</p> : null}
            <p className="text-xs text-muted-foreground">
              {t("esim.giftCards.validUntil", "Valid until {date}", { date: new Date(checked.expiresAt).toLocaleDateString() })}
            </p>
            <Button onClick={redeem} disabled={busy}>
              {busy ? <Loader2 className="me-2 h-4 w-4 animate-spin" /> : null}
              {t("esim.giftCards.redeemNow", "Redeem")}
            </Button>
          </div>
        ) : null}
        {done ? (
          <div className="flex items-start gap-2 rounded-lg border border-primary/40 bg-primary/5 p-3 text-sm">
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
            <div>
              {done.kind === "balance" ? (
                <p>
                  {t("esim.giftCards.redeemedBalance", "{amount} was added to your balance.", { amount: formatMinor(done.amountMinor) })}{" "}
                  <Link href="/account/esims/balance" className="text-primary hover:underline">
                    {t("esim.giftCards.seeBalance", "See my balance")}
                  </Link>
                </p>
              ) : (
                <p>
                  {done.kind === "number"
                    ? t("esim.giftCards.redeemedNumber", "Your phone number is being set up. It will appear in My eSIMs in a moment.")
                    : t("esim.giftCards.redeemedPlan", "Your eSIM is being issued. It will appear in My eSIMs in a moment.")}{" "}
                  <Link href="/account/esims" className="text-primary hover:underline">
                    {t("esim.account.title", "My eSIMs")}
                  </Link>
                </p>
              )}
            </div>
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}

function BuyCard({ shop, formatMinor }: { shop: GiftCardsPage["shop"]; formatMinor: (minor: number) => string }) {
  const t = useFallbackTranslator(useTranslations());
  const router = useRouter();
  const { addItem } = useCart();
  const [kind, setKind] = useState<GiftKind>(shop.kinds[0]);
  const presets = PRESETS.filter((value) => value >= shop.balanceMinMinor && value <= shop.balanceMaxMinor);
  const [amount, setAmount] = useState(((presets[1] ?? presets[0] ?? shop.balanceMinMinor) / 100).toFixed(2));
  const [plan, setPlan] = useState<GiftPlanChoice | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const amountMinor = Math.round(Number(amount) * 100);
  const balanceValid = Number.isFinite(amountMinor) && amountMinor >= shop.balanceMinMinor && amountMinor <= shop.balanceMaxMinor;
  const priceMinor = kind === "balance" ? (balanceValid ? amountMinor : null) : kind === "plan" ? (plan?.priceMinor ?? null) : shop.numbers.priceMinor;
  const ready = kind === "balance" ? balanceValid : kind === "plan" ? Boolean(plan) : shop.numbers.inStock > 0;

  const label = (entry: GiftKind) =>
    entry === "balance"
      ? t("esim.giftCards.kindBalance", "Gift money")
      : entry === "plan"
        ? t("esim.giftCards.kindPlan", "eSIM plan")
        : t("esim.giftCards.kindNumber", "Phone number");

  async function buy() {
    if (!ready || !shop.product) return;
    setBusy(true);
    const note = message.trim() ? { message: message.trim() } : {};
    const giftCard =
      kind === "balance"
        ? { kind, amount: amountMinor, ...note }
        : kind === "plan" && plan
          ? { kind, variantId: plan.variantId, ...(plan.days ? { days: plan.days } : {}), ...note }
          : { kind: "number", ...note };
    try {
      await addItem({
        productId: shop.product.productId,
        variantId: shop.product.variantId,
        quantity: 1,
        price: (priceMinor ?? 0) / 100,
        name: t("esim.giftCards.title", "Gift cards"),
        lineAttributes: { giftCard },
      });
      router.push("/checkout");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{t("esim.giftCards.buy", "Buy a gift card")}</CardTitle>
        <p className="text-sm text-muted-foreground">
          {t(
            "esim.giftCards.buyHint",
            "Pay at checkout, then pass the code on. It works for {days} days; if nobody redeems it, the money goes back to your balance.",
            { days: shop.expiryDays },
          )}
        </p>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-wrap gap-2">
          {shop.kinds.map((entry) => (
            <Button key={entry} type="button" size="sm" variant={kind === entry ? "default" : "outline"} onClick={() => setKind(entry)}>
              {label(entry)}
            </Button>
          ))}
        </div>
        {kind === "balance" ? (
          <div className="space-y-3">
            <p className="text-sm text-muted-foreground">
              {t("esim.giftCards.kindBalanceHint", "Once redeemed, the gift money goes straight into the recipient's wallet balance.")}
            </p>
            {presets.length ? (
              <div className="flex flex-wrap gap-2">
                {presets.map((value) => (
                  <Button
                    key={value}
                    type="button"
                    size="sm"
                    variant={amountMinor === value ? "secondary" : "outline"}
                    onClick={() => setAmount((value / 100).toFixed(2))}
                  >
                    {formatMinor(value)}
                  </Button>
                ))}
              </div>
            ) : null}
            <div className="max-w-xs space-y-1.5">
              <Label htmlFor="gift-buy-amount">{t("esim.giftCards.amount", "Amount")}</Label>
              <Input
                id="gift-buy-amount"
                type="number"
                inputMode="decimal"
                step="0.01"
                min={shop.balanceMinMinor / 100}
                max={shop.balanceMaxMinor / 100}
                value={amount}
                onChange={(event) => setAmount(event.target.value)}
              />
              <p className={cn("text-xs", balanceValid ? "text-muted-foreground" : "text-destructive")}>
                {t("esim.wallet.range", "Between {min} and {max}", { min: formatMinor(shop.balanceMinMinor), max: formatMinor(shop.balanceMaxMinor) })}
              </p>
            </div>
          </div>
        ) : kind === "plan" ? (
          <GiftPlanPicker searchUrl="/api/esim/me/gift-cards/plans" value={plan} onChange={setPlan} formatMinor={formatMinor} />
        ) : (
          <p className="rounded-lg border bg-muted/30 p-3 text-sm">
            {shop.numbers.inStock > 0
              ? t(
                  "esim.giftCards.numberHint",
                  "A phone number picked at random from our ordinary numbers, with its first credit. Whoever redeems the card gets the number.",
                )
              : t("esim.giftCards.numberNone", "No phone numbers are in stock right now.")}
          </p>
        )}
        <div className="space-y-1.5">
          <Label htmlFor="gift-buy-message">{t("esim.giftCards.message", "A message for them (optional)")}</Label>
          <Textarea id="gift-buy-message" rows={2} maxLength={300} value={message} onChange={(event) => setMessage(event.target.value)} />
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Button size="lg" onClick={buy} disabled={!ready || busy || !shop.product}>
            {busy ? <Loader2 className="me-2 h-4 w-4 animate-spin" /> : null}
            {t("esim.wallet.checkout", "Continue to checkout")}
          </Button>
          {priceMinor !== null && ready ? (
            <span className="text-sm text-muted-foreground">{t("esim.giftCards.youPay", "You pay {price}", { price: formatMinor(priceMinor) })}</span>
          ) : null}
        </div>
        <p className="text-xs text-muted-foreground">
          {t("esim.giftCards.aloneNote", "A gift card is paid on its own. Other items in your cart are kept aside and come back after.")}
        </p>
      </CardContent>
    </Card>
  );
}

function BoughtCard({ card, formatMinor }: { card: GiftCardRow; formatMinor: (minor: number) => string }) {
  const t = useFallbackTranslator(useTranslations());
  const router = useRouter();
  const { confirm } = useConfirmation();
  const [code, setCode] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const statusLabel = {
    active: t("esim.giftCards.statusActive", "Not redeemed yet"),
    redeeming: t("esim.giftCards.statusRedeeming", "Being redeemed"),
    redeemed: t("esim.giftCards.statusRedeemed", "Redeemed"),
    cancelled: t("esim.giftCards.statusCancelled", "Cancelled"),
    expired: t("esim.giftCards.statusExpired", "Expired"),
  }[card.status];

  async function show() {
    setBusy(true);
    try {
      setCode((await apiClient.get<{ code: string }>(`/api/esim/me/gift-cards/${card.id}/code`)).code);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }

  async function cancel() {
    const ok = await confirm({
      title: t("esim.giftCards.cancelTitle", "Cancel this gift card?"),
      description: t("esim.giftCards.cancelBody", "The code stops working and what you paid goes back to your balance."),
      confirmText: t("esim.giftCards.cancel", "Cancel card"),
      variant: "destructive",
    });
    if (!ok) return;
    setBusy(true);
    try {
      await apiClient.post(`/api/esim/me/gift-cards/${card.id}`, { action: "cancel" });
      toast.success(t("esim.giftCards.cancelled", "Gift card cancelled. The money is back in your balance."));
      router.refresh();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className={cn(card.status !== "active" && "opacity-75")}>
      <CardContent className="space-y-2 pt-5 text-sm">
        <div className="flex items-start justify-between gap-2">
          <p className="font-medium">
            {card.kind === "balance" ? t("esim.giftCards.givesBalance", "{amount} on your balance", { amount: formatMinor(card.amountMinor) }) : card.title}
          </p>
          <Badge variant={card.status === "active" ? "default" : "outline"}>{statusLabel}</Badge>
        </div>
        {card.status === "active" ? (
          code ? (
            <button
              type="button"
              className="inline-flex items-center gap-2 rounded-md border bg-muted/40 px-2 py-1 font-mono text-base tracking-wider hover:border-primary"
              onClick={() => void navigator.clipboard.writeText(code).then(() => toast.success(t("esim.giftCards.copied", "Code copied")))}
            >
              {code}
              <Copy className="h-4 w-4" />
            </button>
          ) : (
            <Button variant="outline" size="sm" onClick={show} disabled={busy}>
              <Eye className="me-1 h-4 w-4" />
              <span className="font-mono">····{card.last4}</span>
              <span className="ms-1">{t("esim.giftCards.showCode", "Show code")}</span>
            </Button>
          )
        ) : (
          <p className="font-mono text-muted-foreground">····{card.last4}</p>
        )}
        {card.message ? <p className="italic text-muted-foreground">“{card.message}”</p> : null}
        <p className="text-xs text-muted-foreground">
          {card.status === "redeemed" && card.redeemedAt
            ? t("esim.giftCards.redeemedOn", "Redeemed on {date}", { date: new Date(card.redeemedAt).toLocaleDateString() })
            : t("esim.giftCards.validUntil", "Valid until {date}", { date: new Date(card.expiresAt).toLocaleDateString() })}
          {card.refund?.state === "done" && card.refund.amountMinor > 0
            ? ` · ${t("esim.giftCards.refunded", "{amount} back to your balance", { amount: formatMinor(card.refund.amountMinor) })}`
            : ""}
        </p>
        {card.canCancel ? (
          <Button variant="ghost" size="sm" className="text-destructive" onClick={cancel} disabled={busy}>
            {t("esim.giftCards.cancel", "Cancel card")}
          </Button>
        ) : null}
      </CardContent>
    </Card>
  );
}
