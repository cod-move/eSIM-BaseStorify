"use client";

import { useState, useTransition } from "react";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { Copy, Eye, Loader2, Plus, Search, XCircle } from "lucide-react";
import Link from "@/components/language/link";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/components/ui/toast-notification";
import { useConfirmation } from "@/components/ui/confirmation-dialog";
import { usePathname, useRouter } from "@/hooks/use-locale-navigation";
import { useFallbackTranslator } from "@/hooks/use-fallback-translator";
import { cn } from "@/lib/utils";
import { apiClient } from "@/lib/api/client";
import { GiftPlanPicker, type GiftPlanChoice } from "@/components/esim/gift-plan-picker";
import type { AdminGiftCardRow, GiftCardFilters, GiftCardList } from "@/lib/esim/admin/gift-cards";
import type { GiftCardSettings, GiftKind } from "@/lib/esim/gift-cards/rules";

/**
 * Admin → eSIM → Gift cards: every card, made here or bought by shoppers.
 * Make free cards (balance, a plan, or random ordinary numbers held for each
 * card), show a code, cancel an unredeemed card (a shopper's is refunded to
 * their balance), and the settings for shoppers buying them.
 */

const money = (minor: number) => `$${(minor / 100).toFixed(2)}`;
const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString() : "—");
const inAYear = () => new Date(Date.now() + 365 * 86_400_000).toISOString().slice(0, 10);

interface Props {
  list: GiftCardList;
  settings: GiftCardSettings;
  filters: GiftCardFilters;
  canManage: boolean;
}

export function EsimGiftCardsAdmin({ list, settings, filters, canManage }: Props) {
  const t = useFallbackTranslator(useTranslations());
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { confirm } = useConfirmation();
  const [, startTransition] = useTransition();
  const [search, setSearch] = useState(filters.search ?? "");
  const [busy, setBusy] = useState<string | null>(null);
  const [codes, setCodes] = useState<Record<string, string>>({});
  const [making, setMaking] = useState(false);
  const [made, setMade] = useState<string[] | null>(null);

  const navigate = (updates: Record<string, string | undefined>) => {
    const params = new URLSearchParams(searchParams.toString());
    for (const [key, value] of Object.entries(updates)) {
      if (!value) params.delete(key);
      else params.set(key, value);
    }
    if (!("page" in updates)) params.delete("page");
    startTransition(() => router.push(`${pathname}?${params.toString()}`));
  };

  const kindLabel = (kind: GiftKind) =>
    kind === "balance"
      ? t("admin.esim.giftKindBalance", "Gift money")
      : kind === "plan"
        ? t("admin.esim.giftKindPlan", "eSIM plan")
        : t("admin.esim.giftKindNumber", "Phone number");
  const statusLabel = (row: AdminGiftCardRow) =>
    ({
      active: t("admin.esim.giftActive", "Active"),
      redeeming: t("admin.esim.giftRedeeming", "Redeeming"),
      redeemed: t("admin.esim.giftRedeemed", "Redeemed"),
      cancelled: t("admin.esim.giftCancelled", "Cancelled"),
      expired: t("admin.esim.giftExpired", "Expired"),
    })[row.status];

  async function reveal(row: AdminGiftCardRow) {
    setBusy(row.id);
    try {
      const { code } = await apiClient.post<{ code: string }>(`/api/esim/admin/gift-cards/${row.id}/code`);
      setCodes((current) => ({ ...current, [row.id]: code }));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(null);
    }
  }

  async function cancel(row: AdminGiftCardRow) {
    const ok = await confirm({
      title: t("admin.esim.giftCancelTitle", "Cancel this gift card?"),
      description:
        row.origin === "shopper"
          ? t("admin.esim.giftCancelShopper", "Nobody can redeem it after this. What the buyer paid goes back to their balance.")
          : t("admin.esim.giftCancelPlatform", "Nobody can redeem it after this. A number card's number goes back on sale."),
      confirmText: t("admin.esim.giftCancel", "Cancel card"),
      variant: "destructive",
    });
    if (!ok) return;
    setBusy(row.id);
    try {
      await apiClient.post(`/api/esim/admin/gift-cards/${row.id}`, { action: "cancel" });
      toast.success(t("admin.esim.giftCancelledToast", "Gift card cancelled"));
      router.refresh();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(null);
    }
  }

  const views: Array<{ id: NonNullable<GiftCardFilters["status"]>; label: string; count?: number }> = [
    { id: "all", label: t("admin.esim.giftAll", "All") },
    { id: "active", label: t("admin.esim.giftActive", "Active"), count: list.counts.active?.count },
    { id: "redeemed", label: t("admin.esim.giftRedeemed", "Redeemed"), count: list.counts.redeemed?.count },
    { id: "cancelled", label: t("admin.esim.giftCancelled", "Cancelled"), count: list.counts.cancelled?.count },
    { id: "expired", label: t("admin.esim.giftExpired", "Expired"), count: list.counts.expired?.count },
  ];
  const status = filters.status ?? "all";

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">{t("admin.sidebar.esimGiftCards", "Gift cards")}</h1>
          <p className="text-sm text-muted-foreground">
            {t(
              "admin.esim.giftCardsHint",
              "Codes that give balance, an eSIM plan or a phone number. Shoppers buy them at checkout; cards made here are free. A shopper's card that is cancelled or runs out goes back to the buyer's balance.",
            )}
          </p>
        </div>
        {canManage ? (
          <Button onClick={() => setMaking(true)}>
            <Plus className="me-2 h-4 w-4" />
            {t("admin.esim.giftMake", "Make gift cards")}
          </Button>
        ) : null}
      </div>

      <GiftSettingsCard settings={settings} canManage={canManage} />

      <div className="flex flex-wrap gap-1">
        {views.map((entry) => (
          <button
            key={entry.id}
            type="button"
            onClick={() => navigate({ status: entry.id === "all" ? undefined : entry.id })}
            className={cn(
              "rounded-full border px-3 py-1 text-sm",
              status === entry.id ? "border-primary bg-primary/10 font-medium" : "hover:border-foreground/40",
            )}
          >
            {entry.label}
            {entry.count !== undefined ? <span className="ml-1 text-xs text-muted-foreground">({entry.count})</span> : null}
          </button>
        ))}
      </div>

      <div className="flex flex-wrap items-end gap-3">
        <form
          className="relative w-full max-w-xs"
          onSubmit={(event) => {
            event.preventDefault();
            navigate({ search: search.trim() || undefined });
          }}
        >
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder={t("admin.esim.giftSearch", "Last 4 of code, email, order or note")}
            className="pl-9"
          />
        </form>
        <NativeSelect value={filters.kind ?? ""} onChange={(event) => navigate({ kind: event.target.value || undefined })} className="w-40">
          <option value="">{t("admin.esim.giftAllKinds", "All kinds")}</option>
          <option value="balance">{kindLabel("balance")}</option>
          <option value="plan">{kindLabel("plan")}</option>
          <option value="number">{kindLabel("number")}</option>
        </NativeSelect>
        <NativeSelect value={filters.origin ?? ""} onChange={(event) => navigate({ origin: event.target.value || undefined })} className="w-40">
          <option value="">{t("admin.esim.giftAllOrigins", "Made by anyone")}</option>
          <option value="platform">{t("admin.esim.giftOriginPlatform", "The store")}</option>
          <option value="shopper">{t("admin.esim.giftOriginShopper", "Bought by shoppers")}</option>
        </NativeSelect>
        <p className="text-sm text-muted-foreground">
          {t("admin.esim.giftNumbersInStock", "Ordinary numbers in stock: {count}", { count: list.numbersInStock })}
        </p>
      </div>

      <Card>
        <CardContent className="overflow-x-auto p-0">
          <table className="w-full text-sm">
            <thead className="border-b bg-muted/40 text-left text-xs text-muted-foreground">
              <tr>
                <th className="px-3 py-2">{t("admin.esim.giftCode", "Code")}</th>
                <th className="px-3 py-2">{t("admin.esim.giftGives", "Gives")}</th>
                <th className="px-3 py-2">{t("admin.esim.giftMadeBy", "Made by")}</th>
                <th className="px-3 py-2">{t("admin.esim.giftStatus", "Status")}</th>
                <th className="px-3 py-2">{t("admin.esim.giftDates", "Made / expires")}</th>
                <th className="px-3 py-2">{t("admin.esim.giftRedeemedBy", "Redeemed by")}</th>
                <th className="px-3 py-2" />
              </tr>
            </thead>
            <tbody>
              {list.rows.map((row) => (
                <tr key={row.id} className="border-b align-top last:border-0">
                  <td className="px-3 py-2 font-mono">
                    {codes[row.id] ? (
                      <button
                        type="button"
                        className="inline-flex items-center gap-1 hover:text-primary"
                        onClick={() => void navigator.clipboard.writeText(codes[row.id]).then(() => toast.success(t("admin.esim.copied", "Copied")))}
                      >
                        {codes[row.id]}
                        <Copy className="h-3 w-3" />
                      </button>
                    ) : (
                      <span className="inline-flex items-center gap-1">
                        ····{row.last4}
                        {canManage ? (
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-6 w-6"
                            disabled={busy === row.id}
                            onClick={() => reveal(row)}
                            aria-label={t("admin.esim.giftShowCode", "Show code")}
                          >
                            <Eye className="h-3.5 w-3.5" />
                          </Button>
                        ) : null}
                      </span>
                    )}
                    {row.note ? <p className="font-sans text-xs text-muted-foreground">{row.note}</p> : null}
                  </td>
                  <td className="px-3 py-2">
                    <Badge variant="outline" className="me-1">
                      {kindLabel(row.kind)}
                    </Badge>
                    <span>{row.title}</span>
                    {row.msisdn ? <span className="block text-xs text-muted-foreground">+{row.msisdn}</span> : null}
                    <span className="block text-xs text-muted-foreground">{money(row.amountMinor)}</span>
                  </td>
                  <td className="px-3 py-2">
                    {row.origin === "platform" ? t("admin.esim.giftOriginPlatform", "The store") : (row.creator ?? "—")}
                    {row.purchaseOrder ? (
                      <Link href={`/admin/orders/${row.purchaseOrder.id}`} className="block text-xs text-primary hover:underline">
                        {row.purchaseOrder.orderNumber}
                      </Link>
                    ) : null}
                  </td>
                  <td className="px-3 py-2">
                    <Badge variant={row.status === "active" ? "default" : row.status === "redeemed" ? "secondary" : "outline"}>{statusLabel(row)}</Badge>
                    {row.refund?.state === "done" && row.refund.amountMinor > 0 ? (
                      <span className="block text-xs text-muted-foreground">
                        {t("admin.esim.giftRefunded", "{amount} back to the buyer", { amount: money(row.refund.amountMinor) })}
                      </span>
                    ) : row.refund?.state === "manual" ? (
                      <span className="block text-xs text-destructive">{t("admin.esim.giftRefundManual", "Refund by hand")}</span>
                    ) : null}
                  </td>
                  <td className="px-3 py-2 text-xs">
                    {day(row.createdAt)}
                    <span className="block text-muted-foreground">{day(row.expiresAt)}</span>
                  </td>
                  <td className="px-3 py-2 text-xs">
                    {row.redeemer ?? "—"}
                    {row.redeemOrder ? (
                      <Link href={`/admin/orders/${row.redeemOrder.id}`} className="block text-primary hover:underline">
                        {row.redeemOrder.orderNumber}
                      </Link>
                    ) : null}
                    {row.redeemedAt ? <span className="block text-muted-foreground">{day(row.redeemedAt)}</span> : null}
                  </td>
                  <td className="px-3 py-2 text-right">
                    {canManage && row.canCancel ? (
                      <Button variant="ghost" size="sm" disabled={busy === row.id} onClick={() => cancel(row)}>
                        {busy === row.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <XCircle className="h-4 w-4" />}
                        <span className="ms-1">{t("admin.esim.giftCancel", "Cancel card")}</span>
                      </Button>
                    ) : null}
                  </td>
                </tr>
              ))}
              {!list.rows.length ? (
                <tr>
                  <td colSpan={7} className="px-3 py-8 text-center text-muted-foreground">
                    {t("admin.esim.giftNone", "No gift cards yet.")}
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </CardContent>
      </Card>

      {list.pages > 1 ? (
        <div className="flex items-center justify-end gap-2 text-sm">
          <Button variant="outline" size="sm" disabled={list.page <= 1} onClick={() => navigate({ page: String(list.page - 1) })}>
            {t("admin.esim.previous", "Previous")}
          </Button>
          <span>{t("admin.esim.pageOf", "Page {page} of {pages}", { page: list.page, pages: list.pages })}</span>
          <Button variant="outline" size="sm" disabled={list.page >= list.pages} onClick={() => navigate({ page: String(list.page + 1) })}>
            {t("admin.esim.next", "Next")}
          </Button>
        </div>
      ) : null}

      {making ? (
        <MakeGiftCardsDialog
          numbersInStock={list.numbersInStock}
          onClose={() => setMaking(false)}
          onMade={(madeCodes) => {
            setMaking(false);
            setMade(madeCodes);
            router.refresh();
          }}
        />
      ) : null}

      <Dialog open={Boolean(made)} onOpenChange={(open) => (!open ? setMade(null) : undefined)}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{t("admin.esim.giftMadeTitle", "{count} gift cards made", { count: made?.length ?? 0 })}</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">{t("admin.esim.giftMadeHint", "Copy the codes now. You can show a code again later from the list.")}</p>
          <Textarea readOnly value={(made ?? []).join("\n")} rows={Math.min(12, Math.max(3, made?.length ?? 3))} className="font-mono" />
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => void navigator.clipboard.writeText((made ?? []).join("\n")).then(() => toast.success(t("admin.esim.copied", "Copied")))}
            >
              <Copy className="me-2 h-4 w-4" />
              {t("admin.esim.giftCopyAll", "Copy all")}
            </Button>
            <Button onClick={() => setMade(null)}>{t("admin.esim.done", "Done")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function MakeGiftCardsDialog({ numbersInStock, onClose, onMade }: { numbersInStock: number; onClose: () => void; onMade: (codes: string[]) => void }) {
  const t = useFallbackTranslator(useTranslations());
  const [kind, setKind] = useState<GiftKind>("balance");
  const [amount, setAmount] = useState("10.00");
  const [plan, setPlan] = useState<GiftPlanChoice | null>(null);
  const [count, setCount] = useState("1");
  const [expiresOn, setExpiresOn] = useState(inAYear());
  const [message, setMessage] = useState("");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const amountMinor = Math.round(Number(amount) * 100);
  const howMany = Math.round(Number(count));
  const valid =
    howMany >= 1 &&
    howMany <= 200 &&
    /^\d{4}-\d{2}-\d{2}$/.test(expiresOn) &&
    (kind === "balance" ? amountMinor > 0 : kind === "plan" ? Boolean(plan) : numbersInStock >= howMany);

  async function make() {
    setSaving(true);
    try {
      const { cards } = await apiClient.post<{ cards: Array<{ code: string }> }>("/api/esim/admin/gift-cards", {
        kind,
        count: howMany,
        expiresOn,
        message: message.trim() || null,
        note: note.trim() || null,
        ...(kind === "balance" ? { amountMinor } : {}),
        ...(kind === "plan" && plan ? { variantId: plan.variantId, days: plan.days } : {}),
      });
      onMade(cards.map((card) => card.code));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => (!open ? onClose() : undefined)}>
      <DialogContent className="max-h-[90vh] max-w-xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t("admin.esim.giftMake", "Make gift cards")}</DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          <div className="flex flex-wrap gap-2">
            {(["balance", "plan", "number"] as const).map((entry) => (
              <Button key={entry} type="button" size="sm" variant={kind === entry ? "default" : "outline"} onClick={() => setKind(entry)}>
                {entry === "balance"
                  ? t("admin.esim.giftKindBalance", "Gift money")
                  : entry === "plan"
                    ? t("admin.esim.giftKindPlan", "eSIM plan")
                    : t("admin.esim.giftKindNumber", "Phone number")}
              </Button>
            ))}
          </div>
          {kind === "balance" ? (
            <div className="max-w-xs space-y-1.5">
              <p className="text-sm text-muted-foreground">
                {t("admin.esim.giftKindBalanceHint", "Once redeemed, the gift money goes straight into the recipient's wallet balance.")}
              </p>
              <Label htmlFor="gift-amount">{t("admin.esim.giftAmount", "Amount (USD)")}</Label>
              <Input id="gift-amount" type="number" min={0.01} step="0.01" value={amount} onChange={(event) => setAmount(event.target.value)} />
            </div>
          ) : kind === "plan" ? (
            <GiftPlanPicker searchUrl="/api/esim/admin/gift-cards/plans" value={plan} onChange={setPlan} formatMinor={money} />
          ) : (
            <p className="rounded-lg border bg-muted/30 p-3 text-sm">
              {t("admin.esim.giftNumberHint", "Each card holds a random ordinary number (no premium) with the smallest first credit. {count} in stock.", {
                count: numbersInStock,
              })}
            </p>
          )}
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="gift-count">{t("admin.esim.giftCount", "How many")}</Label>
              <Input id="gift-count" type="number" min={1} max={200} value={count} onChange={(event) => setCount(event.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="gift-expires">{t("admin.esim.giftExpiresOn", "Works until")}</Label>
              <Input id="gift-expires" type="date" value={expiresOn} onChange={(event) => setExpiresOn(event.target.value)} />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="gift-message">{t("admin.esim.giftMessage", "Message for whoever redeems it (optional)")}</Label>
            <Textarea id="gift-message" maxLength={300} rows={2} value={message} onChange={(event) => setMessage(event.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="gift-note">{t("admin.esim.giftNote", "Note for admins (optional, e.g. a campaign name)")}</Label>
            <Input id="gift-note" maxLength={200} value={note} onChange={(event) => setNote(event.target.value)} />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t("admin.esim.cancel", "Cancel")}
          </Button>
          <Button onClick={make} disabled={!valid || saving}>
            {saving ? <Loader2 className="me-2 h-4 w-4 animate-spin" /> : null}
            {t("admin.esim.giftMakeButton", "Make {count} cards", { count: howMany || 0 })}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function GiftSettingsCard({ settings, canManage }: { settings: GiftCardSettings; canManage: boolean }) {
  const t = useFallbackTranslator(useTranslations());
  const router = useRouter();
  const [value, setValue] = useState(settings);
  const [saving, setSaving] = useState(false);
  const changed = JSON.stringify(value) !== JSON.stringify(settings);

  async function save() {
    setSaving(true);
    try {
      await apiClient.post("/api/esim/admin/gift-cards/settings", value);
      toast.success(t("admin.esim.saved", "Saved"));
      router.refresh();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setSaving(false);
    }
  }

  const toggleKind = (kind: GiftKind, on: boolean) =>
    setValue({ ...value, kinds: on ? [...new Set([...value.kinds, kind])] : value.kinds.filter((entry) => entry !== kind) });
  const dollars = (key: "balanceMinMinor" | "balanceMaxMinor", label: string) => (
    <div className="space-y-1.5">
      <Label htmlFor={`gift-${key}`}>{label}</Label>
      <Input
        id={`gift-${key}`}
        type="number"
        min={1}
        step="0.01"
        className="w-32"
        disabled={!canManage}
        value={(value[key] / 100).toString()}
        onChange={(event) => setValue({ ...value, [key]: Math.max(0, Math.round(Number(event.target.value) * 100) || 0) })}
      />
    </div>
  );

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-4 space-y-0">
        <div>
          <CardTitle className="text-base">{t("admin.esim.giftShopTitle", "Shoppers buying gift cards")}</CardTitle>
          <p className="text-sm text-muted-foreground">
            {t(
              "admin.esim.giftShopHint",
              "Signed-in shoppers buy gift cards under My eSIMs → Gift cards and pay at checkout. Cards made here are not affected.",
            )}
          </p>
        </div>
        <Switch
          checked={value.enabled}
          disabled={!canManage}
          onCheckedChange={(enabled) => setValue({ ...value, enabled })}
          aria-label={t("admin.esim.giftShopEnabled", "Shoppers can buy gift cards")}
        />
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-wrap gap-4">
          {(["balance", "plan", "number"] as const).map((kind) => (
            <label key={kind} className="flex items-center gap-2 text-sm">
              <Checkbox checked={value.kinds.includes(kind)} disabled={!canManage} onCheckedChange={(on) => toggleKind(kind, on === true)} />
              {kind === "balance"
                ? t("admin.esim.giftKindBalance", "Gift money")
                : kind === "plan"
                  ? t("admin.esim.giftKindPlan", "eSIM plan")
                  : t("admin.esim.giftKindNumber", "Phone number")}
            </label>
          ))}
        </div>
        <div className="grid gap-4 sm:grid-cols-4">
          <div className="space-y-1.5">
            <Label htmlFor="gift-expiryDays">{t("admin.esim.giftExpiryDays", "Days a card lasts")}</Label>
            <Input
              id="gift-expiryDays"
              type="number"
              min={1}
              max={3650}
              className="w-32"
              disabled={!canManage}
              value={String(value.expiryDays)}
              onChange={(event) => setValue({ ...value, expiryDays: Math.max(1, Math.round(Number(event.target.value)) || 1) })}
            />
          </div>
          {dollars("balanceMinMinor", t("admin.esim.giftBalanceMin", "Smallest gift money card"))}
          {dollars("balanceMaxMinor", t("admin.esim.giftBalanceMax", "Largest gift money card"))}
        </div>
        {canManage ? (
          <Button onClick={save} disabled={!changed || saving}>
            {saving ? <Loader2 className="me-2 h-4 w-4 animate-spin" /> : null}
            {t("admin.esim.save", "Save")}
          </Button>
        ) : null}
      </CardContent>
    </Card>
  );
}
