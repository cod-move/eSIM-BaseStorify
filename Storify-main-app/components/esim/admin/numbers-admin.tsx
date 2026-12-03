"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { ChevronLeft, ChevronRight, Loader2, Pencil, Search, Tags, Trash2, Upload, Wallet } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/components/ui/toast-notification";
import { useConfirmation } from "@/components/ui/confirmation-dialog";
import { usePathname, useRouter } from "@/hooks/use-locale-navigation";
import { useFallbackTranslator } from "@/hooks/use-fallback-translator";
import { apiClient } from "@/lib/api/client";
import type { AdminNumber, AdminNumberFilters, AdminNumberList, NumberImportReport } from "@/lib/esim/admin/numbers";
import type { EsimNumberStatus } from "@/models/esim-number.model";
import { NumberCreditDialog } from "@/components/esim/admin/number-credit-dialog";

/** Admin → eSIM → Numbers (NUM-01): the number-card stock. The query string is the table's state. */

const STATUSES: Array<EsimNumberStatus | "all"> = ["all", "available", "reserved", "sold", "retired"];
const STATUS_VARIANT: Record<EsimNumberStatus, "default" | "secondary" | "outline" | "destructive"> = {
  available: "default",
  reserved: "outline",
  sold: "secondary",
  retired: "destructive",
};

const dollars = (minor: number) => (minor / 100).toFixed(2);
const toCents = (value: string) => {
  const match = /^(\d{1,7})(?:\.(\d{1,2}))?$/.exec(value.trim());
  return match ? Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0")) : null;
};

const PROBLEM_LABELS: Record<NumberImportReport["problems"][number]["reason"], [string, string]> = {
  fields: ["admin.esim.numberProblemFields", "too few fields"],
  msisdn: ["admin.esim.numberProblemMsisdn", "not a phone number"],
  iccid: ["admin.esim.numberProblemIccid", "ICCID is not 18–22 digits"],
  lpa: ["admin.esim.numberProblemLpa", "no valid LPA"],
  price: ["admin.esim.numberProblemPrice", "price is not an amount"],
  sale: ["admin.esim.numberProblemSale", "discount price is not below the price"],
  duplicate: ["admin.esim.numberProblemDuplicate", "repeated in this batch"],
};

export function EsimNumbersAdmin({ list, filters, canManage }: { list: AdminNumberList; filters: AdminNumberFilters; canManage: boolean }) {
  const t = useFallbackTranslator(useTranslations());
  const router = useRouter();
  const pathname = usePathname();
  const { confirm } = useConfirmation();
  const [isPending, startTransition] = useTransition();
  const [search, setSearch] = useState(filters.search ?? "");
  const [editing, setEditing] = useState<{ row: AdminNumber; price: string; sale: string; premium: string; note: string } | null>(null);
  const [repricing, setRepricing] = useState(false);
  const [importing, setImporting] = useState(false);
  const [credit, setCredit] = useState<AdminNumber | null>(null);
  // Numbers ticked for putting on or taking off sale together (unsold ones only).
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);

  const statusLabel = (status: EsimNumberStatus | "all") =>
    ({
      all: t("admin.esim.numbersAll", "All"),
      available: t("admin.esim.numberAvailable", "Free"),
      reserved: t("admin.esim.numberReserved", "Held"),
      sold: t("admin.esim.numberSold", "Sold"),
      retired: t("admin.esim.numberRetired", "Off sale"),
    })[status];

  function go(next: Partial<AdminNumberFilters>) {
    const merged = { ...filters, ...next };
    const query = new URLSearchParams();
    if (merged.status && merged.status !== "all") query.set("status", merged.status);
    if (merged.dialCode) query.set("dialCode", merged.dialCode);
    if (merged.search?.trim()) query.set("search", merged.search.trim());
    if (merged.page && merged.page > 1) query.set("page", String(merged.page));
    startTransition(() => router.push(query.size ? `${pathname}?${query}` : pathname));
  }

  async function post(body: Record<string, unknown>, done: string) {
    setBusy(true);
    try {
      await apiClient.post("/api/esim/admin/numbers", body);
      toast.success(done);
      setEditing(null);
      router.refresh();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }

  const saleProblem = (() => {
    if (!editing || !editing.sale.trim()) return null;
    const sale = toCents(editing.sale);
    const price = toCents(editing.price);
    if (sale === null) return t("admin.esim.numberSaleNotAmount", "The discount price is not an amount");
    return price !== null && sale >= price ? t("admin.esim.numberSaleTooHigh", "The discount price must be below the price") : null;
  })();

  const free = (row: AdminNumber) => row.status === "available" || row.status === "retired";
  const pickable = list.rows.filter(free);
  const pickedRows = pickable.filter((row) => picked.has(row.id));
  const allPicked = pickable.length > 0 && pickedRows.length === pickable.length;
  const toggle = (id: string, on: boolean) =>
    setPicked((current) => {
      const next = new Set(current);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  async function setStatus(status: "available" | "retired") {
    const ids = pickedRows.filter((row) => row.status !== status).map((row) => row.id);
    if (!ids.length) {
      toast.success(status === "available" ? t("admin.esim.numbersAlreadyOn", "Already on sale") : t("admin.esim.numbersAlreadyOff", "Already off sale"));
      return;
    }
    setBusy(true);
    try {
      const result = await apiClient.post<{ changed: number }>("/api/esim/admin/numbers", { action: "status", ids, status });
      toast.success(
        status === "available"
          ? t("admin.esim.numbersPutOn", "{count} numbers put on sale", { count: result.changed })
          : t("admin.esim.numbersTakenOff", "{count} numbers taken off sale", { count: result.changed }),
      );
      setPicked(new Set());
      router.refresh();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">{t("admin.sidebar.esimNumbers", "Numbers")}</h1>
          <p className="text-sm text-muted-foreground">
            {t("admin.esim.numbersHint", "TopConnect number cards held as stock. {available} free · {reserved} held · {sold} sold · {retired} off sale", list.counts)}
          </p>
        </div>
        {canManage ? (
          <Button onClick={() => setImporting(true)}>
            <Upload className="mr-2 h-4 w-4" /> {t("admin.esim.importNumbers", "Import numbers")}
          </Button>
        ) : null}
      </div>

      {list.productProblem ? (
        <div className="rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">
          {t("admin.esim.numberProductProblem", "Numbers cannot be bought yet: the store product they are sold as could not be made ({reason}).", { reason: list.productProblem })}
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        <div className="flex flex-wrap gap-1 rounded-lg border p-1">
          {STATUSES.map((status) => (
            <Button
              key={status}
              size="sm"
              variant={(filters.status ?? "all") === status ? "default" : "ghost"}
              onClick={() => go({ status, page: 1 })}
            >
              {statusLabel(status)}
            </Button>
          ))}
        </div>
        <Select value={filters.dialCode ?? "any"} onValueChange={(value) => go({ dialCode: value === "any" ? undefined : value, page: 1 })}>
          <SelectTrigger className="w-36" aria-label={t("admin.esim.dialCode", "Country code")}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="any">{t("admin.esim.anyDialCode", "Any code")}</SelectItem>
            {list.dialCodes.map((code) => (
              <SelectItem key={code} value={code}>
                +{code}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <form
          className="relative min-w-60 flex-1 sm:max-w-sm"
          onSubmit={(event) => {
            event.preventDefault();
            go({ search, page: 1 });
          }}
        >
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder={t("admin.esim.searchNumbers", "Number, ICCID, batch or customer email")}
            className="pl-9"
          />
        </form>
        {isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
      </div>

      {canManage && pickedRows.length ? (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-muted/40 p-2 text-sm">
          <span className="px-1 font-medium">{t("admin.esim.numbersPicked", "{count} selected", { count: pickedRows.length })}</span>
          <Button size="sm" disabled={busy} onClick={() => void setStatus("available")}>
            {t("admin.esim.numbersPutOnSale", "Put on sale")}
          </Button>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => void setStatus("retired")}>
            {t("admin.esim.numbersTakeOffSale", "Take off sale")}
          </Button>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => setRepricing(true)}>
            <Tags className="mr-1.5 h-4 w-4" /> {t("admin.esim.numbersReprice", "Change prices")}
          </Button>
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => setPicked(new Set())}>
            {t("admin.esim.clearSelection", "Clear")}
          </Button>
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
        </div>
      ) : null}

      <Card>
        <CardContent className="pt-6">
          {list.rows.length ? (
            <Table>
              <TableHeader>
                <TableRow>
                  {canManage ? (
                    <TableHead className="w-8">
                      <Checkbox
                        checked={allPicked}
                        disabled={!pickable.length}
                        onCheckedChange={(on) => setPicked(on === true ? new Set(pickable.map((row) => row.id)) : new Set())}
                        aria-label={t("admin.esim.selectAll", "Select all")}
                      />
                    </TableHead>
                  ) : null}
                  <TableHead>{t("admin.esim.number", "Number")}</TableHead>
                  <TableHead>ICCID</TableHead>
                  <TableHead className="text-right">{t("admin.esim.numberPrice", "Price")} ({list.currency})</TableHead>
                  <TableHead className="text-right">{t("admin.esim.numberPremium", "Premium")} ({list.currency})</TableHead>
                  <TableHead>{t("admin.esim.status", "Status")}</TableHead>
                  <TableHead>{t("admin.esim.customer", "Customer")}</TableHead>
                  <TableHead>{t("admin.esim.batch", "Batch")}</TableHead>
                  {canManage ? <TableHead /> : null}
                </TableRow>
              </TableHeader>
              <TableBody>
                {list.rows.map((row) => (
                  <TableRow key={row.id}>
                    {canManage ? (
                      <TableCell className="w-8">
                        {free(row) ? (
                          <Checkbox checked={picked.has(row.id)} onCheckedChange={(on) => toggle(row.id, on === true)} aria-label={`+${row.msisdn}`} />
                        ) : null}
                      </TableCell>
                    ) : null}
                    <TableCell className="whitespace-nowrap font-medium">
                      +{row.dialCode} {row.nationalNumber}
                      {row.country ? <span className="ml-1 text-xs text-muted-foreground">{row.country}</span> : null}
                      {row.note ? <div className="max-w-56 truncate text-xs font-normal text-muted-foreground">{row.note}</div> : null}
                    </TableCell>
                    <TableCell className="font-mono text-xs">{row.iccid}</TableCell>
                    <TableCell className="text-right tabular-nums">
                      {row.salePriceMinor !== null ? (
                        <>
                          <s className="mr-1.5 text-xs text-muted-foreground">{dollars(row.priceMinor)}</s>
                          <span className="font-medium text-destructive">{dollars(row.salePriceMinor)}</span>
                        </>
                      ) : (
                        dollars(row.priceMinor)
                      )}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{row.premiumMinor ? dollars(row.premiumMinor) : "—"}</TableCell>
                    <TableCell>
                      <Badge variant={STATUS_VARIANT[row.status]}>{statusLabel(row.status)}</Badge>
                      {row.reservedUntil && row.status === "reserved" ? (
                        <div className="text-xs text-muted-foreground">
                          {t("admin.esim.heldUntil", "until {time}", { time: new Date(row.reservedUntil).toLocaleTimeString() })}
                        </div>
                      ) : null}
                    </TableCell>
                    <TableCell className="text-sm">{row.customer ?? "—"}</TableCell>
                    <TableCell className="text-xs text-muted-foreground">{row.batch ?? ""}</TableCell>
                    {canManage ? (
                      <TableCell className="whitespace-nowrap text-right">
                        <Button size="sm" variant="ghost" aria-label={t("admin.esim.cardCredit.button", "Card credit")} title={t("admin.esim.cardCredit.button", "Card credit")} onClick={() => setCredit(row)}>
                          <Wallet className="h-4 w-4" />
                        </Button>
                        {free(row) ? (
                          <>
                            <Button
                              size="sm"
                              variant="ghost"
                              aria-label={t("admin.esim.edit", "Edit")}
                              onClick={() =>
                                setEditing({
                                  row,
                                  price: dollars(row.priceMinor),
                                  sale: row.salePriceMinor === null ? "" : dollars(row.salePriceMinor),
                                  premium: dollars(row.premiumMinor),
                                  note: row.note ?? "",
                                })
                              }
                            >
                              <Pencil className="h-4 w-4" />
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              className="text-destructive"
                              aria-label={t("admin.esim.remove", "Remove")}
                              onClick={async () => {
                                if (await confirm({ title: t("admin.esim.removeNumber", "Remove this number from stock?"), description: `+${row.msisdn}` })) {
                                  await post({ action: "delete", ids: [row.id] }, t("admin.esim.deleted", "Removed"));
                                }
                              }}
                            >
                              <Trash2 className="h-4 w-4" />
                            </Button>
                          </>
                        ) : null}
                      </TableCell>
                    ) : null}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          ) : (
            <p className="py-6 text-center text-sm text-muted-foreground">{t("admin.esim.noNumbers", "No numbers match.")}</p>
          )}
          {list.pages > 1 ? (
            <div className="mt-4 flex items-center justify-end gap-2 text-sm">
              <span className="text-muted-foreground">{t("admin.esim.pageOf", "Page {page} of {pages} · {total} numbers", { page: list.page, pages: list.pages, total: list.total })}</span>
              <Button size="icon" variant="outline" disabled={list.page <= 1} onClick={() => go({ page: list.page - 1 })} aria-label={t("admin.esim.previous", "Previous")}>
                <ChevronLeft className="h-4 w-4" />
              </Button>
              <Button size="icon" variant="outline" disabled={list.page >= list.pages} onClick={() => go({ page: list.page + 1 })} aria-label={t("admin.esim.next", "Next")}>
                <ChevronRight className="h-4 w-4" />
              </Button>
            </div>
          ) : null}
        </CardContent>
      </Card>

      <Dialog open={editing !== null} onOpenChange={(open) => !open && setEditing(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{editing ? `+${editing.row.dialCode} ${editing.row.nationalNumber}` : ""}</DialogTitle>
          </DialogHeader>
          {editing ? (
            <div className="space-y-3">
              <div className="grid gap-3 sm:grid-cols-3">
                <div className="space-y-1.5">
                  <Label htmlFor="number-price">{t("admin.esim.priceIn", "Price ({currency})", { currency: list.currency })}</Label>
                  <Input id="number-price" inputMode="decimal" value={editing.price} onChange={(event) => setEditing({ ...editing, price: event.target.value })} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="number-sale">{t("admin.esim.numberSalePriceIn", "Discount price ({currency})", { currency: list.currency })}</Label>
                  <Input
                    id="number-sale"
                    inputMode="decimal"
                    placeholder={t("admin.esim.numberNoDiscount", "No discount")}
                    value={editing.sale}
                    onChange={(event) => setEditing({ ...editing, sale: event.target.value })}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="number-premium">{t("admin.esim.numberPremiumIn", "Premium for a memorable number ({currency})", { currency: list.currency })}</Label>
                  <Input id="number-premium" inputMode="decimal" value={editing.premium} onChange={(event) => setEditing({ ...editing, premium: event.target.value })} />
                </div>
              </div>
              <p className="text-xs text-muted-foreground">
                {t("admin.esim.numberSaleHint", "With a discount price the number sells at it and its price shows struck through. It must be below the price; the premium is not discounted.")}
              </p>
              {saleProblem ? <p className="text-xs text-destructive">{saleProblem}</p> : null}
              <div className="space-y-1.5">
                <Label htmlFor="number-note">{t("admin.esim.note", "Note")}</Label>
                <Input id="number-note" maxLength={500} value={editing.note} onChange={(event) => setEditing({ ...editing, note: event.target.value })} />
              </div>
            </div>
          ) : null}
          <DialogFooter className="gap-2 sm:justify-between">
            {editing ? (
              <Button
                variant="outline"
                disabled={busy}
                onClick={() =>
                  post(
                    { action: "update", id: editing.row.id, status: editing.row.status === "retired" ? "available" : "retired" },
                    editing.row.status === "retired" ? t("admin.esim.numberBackOnSale", "Back on sale") : t("admin.esim.numberTakenOff", "Taken off sale"),
                  )
                }
              >
                {editing.row.status === "retired" ? t("admin.esim.putOnSale", "Put back on sale") : t("admin.esim.takeOffSale", "Take off sale")}
              </Button>
            ) : null}
            <div className="flex flex-col-reverse gap-2 sm:flex-row">
              <Button variant="ghost" disabled={busy} onClick={() => setEditing(null)}>
                {t("admin.esim.cancelEdit", "Cancel")}
              </Button>
              <Button
                disabled={busy || !editing || toCents(editing.price) === null || toCents(editing.premium) === null || saleProblem !== null}
                onClick={() =>
                  editing &&
                  post(
                    {
                      action: "update",
                      id: editing.row.id,
                      priceMinor: toCents(editing.price),
                      salePriceMinor: editing.sale.trim() ? toCents(editing.sale) : null,
                      premiumMinor: toCents(editing.premium),
                      note: editing.note || null,
                    },
                    t("admin.esim.saved", "Saved"),
                  )
                }
              >
                {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
                {t("admin.esim.save", "Save")}
              </Button>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <RepriceDialog
        open={repricing}
        currency={list.currency}
        ids={pickedRows.map((row) => row.id)}
        onClose={() => setRepricing(false)}
        onDone={() => {
          setRepricing(false);
          setPicked(new Set());
          router.refresh();
        }}
      />

      <NumberCreditDialog
        numberId={credit?.id ?? null}
        title={credit ? `+${credit.dialCode} ${credit.nationalNumber}` : ""}
        canManage={canManage}
        onClose={() => setCredit(null)}
      />

      <ImportDialog
        currency={list.currency}
        open={importing}
        onClose={() => setImporting(false)}
        onImported={() => {
          setImporting(false);
          router.refresh();
        }}
        problemLabel={(reason) => t(...PROBLEM_LABELS[reason])}
      />
    </div>
  );
}

function ImportDialog({
  currency,
  open,
  onClose,
  onImported,
  problemLabel,
}: {
  currency: string;
  open: boolean;
  onClose: () => void;
  onImported: () => void;
  problemLabel: (reason: NumberImportReport["problems"][number]["reason"]) => string;
}) {
  const t = useFallbackTranslator(useTranslations());
  const [form, setForm] = useState({ text: "", dialCode: "", price: "", sale: "", premium: "0", batch: "" });
  const [report, setReport] = useState<{ dryRun: boolean; result: NumberImportReport } | null>(null);
  const [busy, setBusy] = useState(false);
  const price = toCents(form.price);
  const premium = toCents(form.premium || "0");
  const sale = form.sale.trim() ? toCents(form.sale) : null;
  const saleProblem = !form.sale.trim()
    ? null
    : sale === null
      ? t("admin.esim.numberSaleNotAmount", "The discount price is not an amount")
      : price !== null && sale >= price
        ? t("admin.esim.numberSaleTooHigh", "The discount price must be below the price")
        : null;
  const ready = form.text.trim() && price !== null && premium !== null && saleProblem === null;

  async function run(dryRun: boolean) {
    setBusy(true);
    try {
      const result = await apiClient.post<NumberImportReport>("/api/esim/admin/numbers", {
        action: "import",
        text: form.text,
        dialCode: form.dialCode.trim(),
        priceMinor: price,
        premiumMinor: premium,
        salePriceMinor: sale,
        batch: form.batch.trim() || undefined,
        dryRun,
      });
      setReport({ dryRun, result });
      if (!dryRun) {
        toast.success(t("admin.esim.numbersImported", "{count} numbers imported", { count: result.imported }));
        if (!result.problems.length) {
          setForm({ ...form, text: "", batch: "" });
          setReport(null);
          onImported();
        }
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="flex max-h-[90vh] max-w-2xl flex-col">
        <DialogHeader>
          <DialogTitle>{t("admin.esim.importNumbers", "Import numbers")}</DialogTitle>
          <DialogDescription>
            {t(
              "admin.esim.importNumbersHint",
              "One card per line, as TopConnect sends them: MSISDN ICCID LPA PIN1 PUK1 PIN2 PUK2, separated by spaces, tabs or commas. A line may end with its own price, premium and discount price. Numbers already in stock are skipped.",
            )}
          </DialogDescription>
        </DialogHeader>
        <div className="-mx-1 min-h-0 flex-1 space-y-3 overflow-y-auto px-1">
          <Textarea
            rows={8}
            className="max-h-64 overflow-y-auto font-mono text-xs [field-sizing:fixed]"
            value={form.text}
            placeholder="37255501234 8937204017000000001 LPA:1$rsp.example.com$ABC 1234 12345678 5678 87654321"
            onChange={(event) => {
              setForm({ ...form, text: event.target.value });
              setReport(null);
            }}
          />
          <div className="grid gap-3 sm:grid-cols-5">
            <div className="space-y-1.5">
              <Label htmlFor="import-dial">{t("admin.esim.dialCode", "Country code")}</Label>
              <Input id="import-dial" placeholder="372" value={form.dialCode} onChange={(event) => setForm({ ...form, dialCode: event.target.value })} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="import-price">{t("admin.esim.priceIn", "Price ({currency})", { currency })}</Label>
              <Input id="import-price" inputMode="decimal" value={form.price} onChange={(event) => setForm({ ...form, price: event.target.value })} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="import-sale">{t("admin.esim.numberSaleShortIn", "Discount ({currency})", { currency })}</Label>
              <Input
                id="import-sale"
                inputMode="decimal"
                placeholder={t("admin.esim.numberSaleNone", "None")}
                value={form.sale}
                aria-invalid={saleProblem !== null}
                onChange={(event) => setForm({ ...form, sale: event.target.value })}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="import-premium">{t("admin.esim.numberPremiumShortIn", "Premium ({currency})", { currency })}</Label>
              <Input id="import-premium" inputMode="decimal" value={form.premium} onChange={(event) => setForm({ ...form, premium: event.target.value })} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="import-batch">{t("admin.esim.batch", "Batch")}</Label>
              <Input id="import-batch" maxLength={80} value={form.batch} onChange={(event) => setForm({ ...form, batch: event.target.value })} />
            </div>
          </div>
          {saleProblem ? <p className="text-xs text-destructive">{saleProblem}</p> : null}
          <p className="text-xs text-muted-foreground">
            {t("admin.esim.dialCodeHint", "Leave the country code empty when every number already starts with its own.")}
          </p>
          {report ? (
            <div className="rounded-lg border p-3 text-sm">
              <div className="font-medium">
                {report.dryRun
                  ? t("admin.esim.numbersCheckResult", "{imported} would be imported · {existing} already in stock · {problems} lines with problems", {
                      imported: report.result.imported,
                      existing: report.result.existing,
                      problems: report.result.problems.length,
                    })
                  : t("admin.esim.numbersImportResult", "{imported} imported · {existing} already in stock · {problems} lines with problems", {
                      imported: report.result.imported,
                      existing: report.result.existing,
                      problems: report.result.problems.length,
                    })}
              </div>
              {report.result.problems.length ? (
                <ul className="mt-2 max-h-40 space-y-1 overflow-y-auto text-xs">
                  {report.result.problems.slice(0, 100).map((problem) => (
                    <li key={problem.line}>
                      <span className="font-medium text-destructive">
                        {t("admin.esim.lineNumber", "Line {line}", { line: problem.line })}: {problemLabel(problem.reason)}
                      </span>{" "}
                      <span className="font-mono text-muted-foreground">{problem.text}</span>
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          ) : null}
        </div>
        <DialogFooter className="shrink-0 gap-2">
          <Button variant="ghost" disabled={busy} onClick={onClose}>
            {t("admin.esim.cancelEdit", "Cancel")}
          </Button>
          <Button variant="outline" disabled={busy || !ready} onClick={() => run(true)}>
            {t("admin.esim.check", "Check")}
          </Button>
          <Button disabled={busy || !ready} onClick={() => run(false)}>
            {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
            {t("admin.esim.import", "Import")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Changes the price, discount price or premium of the ticked numbers at once.
 * A field left empty stays as each number has it; the discount can also be
 * taken away. Numbers whose price would not stay above the discount are left.
 */
function RepriceDialog({ open, currency, ids, onClose, onDone }: { open: boolean; currency: string; ids: string[]; onClose: () => void; onDone: () => void }) {
  const t = useFallbackTranslator(useTranslations());
  const [form, setForm] = useState({ price: "", sale: "", clearSale: false, premium: "" });
  const [busy, setBusy] = useState(false);
  const parse = (value: string) => (value.trim() ? toCents(value) : undefined);
  const price = parse(form.price);
  const sale = form.clearSale ? null : parse(form.sale);
  const premium = parse(form.premium);
  const invalid = price === null || (!form.clearSale && sale === null) || premium === null;
  const empty = price === undefined && sale === undefined && premium === undefined;
  const saleTooHigh = typeof sale === "number" && typeof price === "number" && sale >= price;

  async function run() {
    setBusy(true);
    try {
      const result = await apiClient.post<{ changed: number; discountTooHigh: number; unavailable: number }>("/api/esim/admin/numbers", {
        action: "reprice",
        ids,
        ...(price !== undefined ? { priceMinor: price } : {}),
        ...(sale !== undefined ? { salePriceMinor: sale } : {}),
        ...(premium !== undefined ? { premiumMinor: premium } : {}),
      });
      const skipped = result.discountTooHigh + result.unavailable;
      toast.success(
        skipped
          ? t("admin.esim.numbersRepricedSkipped", "{count} numbers changed; {skipped} left as they were (discount not below the price, or sold meanwhile)", { count: result.changed, skipped })
          : t("admin.esim.numbersRepriced", "{count} numbers changed", { count: result.changed }),
      );
      setForm({ price: "", sale: "", clearSale: false, premium: "" });
      onDone();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("admin.esim.numbersRepriceTitle", "Change the prices of {count} numbers", { count: ids.length })}</DialogTitle>
          <DialogDescription>{t("admin.esim.numbersRepriceHint", "Fill in only what should change; an empty field stays as each number has it.")}</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="space-y-1.5">
              <Label htmlFor="reprice-price">{t("admin.esim.priceIn", "Price ({currency})", { currency })}</Label>
              <Input id="reprice-price" inputMode="decimal" placeholder={t("admin.esim.unchanged", "Unchanged")} value={form.price} onChange={(event) => setForm({ ...form, price: event.target.value })} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="reprice-sale">{t("admin.esim.numberSalePriceIn", "Discount price ({currency})", { currency })}</Label>
              <Input
                id="reprice-sale"
                inputMode="decimal"
                disabled={form.clearSale}
                placeholder={t("admin.esim.unchanged", "Unchanged")}
                value={form.clearSale ? "" : form.sale}
                onChange={(event) => setForm({ ...form, sale: event.target.value })}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="reprice-premium">{t("admin.esim.numberPremiumShortIn", "Premium ({currency})", { currency })}</Label>
              <Input id="reprice-premium" inputMode="decimal" placeholder={t("admin.esim.unchanged", "Unchanged")} value={form.premium} onChange={(event) => setForm({ ...form, premium: event.target.value })} />
            </div>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <Checkbox checked={form.clearSale} onCheckedChange={(on) => setForm({ ...form, clearSale: on === true })} />
            {t("admin.esim.numbersClearSale", "Take the discount price away")}
          </label>
          {saleTooHigh ? <p className="text-xs text-destructive">{t("admin.esim.numberSaleTooHigh", "The discount price must be below the price")}</p> : null}
          {!form.clearSale && typeof sale === "number" && price === undefined ? (
            <p className="text-xs text-muted-foreground">{t("admin.esim.numbersSaleSkip", "Numbers whose price is not above the discount price are left as they were.")}</p>
          ) : null}
        </div>
        <DialogFooter className="gap-2">
          <Button variant="ghost" disabled={busy} onClick={onClose}>
            {t("admin.esim.cancelEdit", "Cancel")}
          </Button>
          <Button disabled={busy || invalid || empty || saleTooHigh || !ids.length} onClick={() => void run()}>
            {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
            {t("admin.esim.apply", "Apply")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
