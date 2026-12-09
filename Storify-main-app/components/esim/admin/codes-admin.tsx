"use client";

import { createContext, useContext, useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { Eye, Loader2, Plus, Trash2, Upload } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/components/ui/toast-notification";
import { useRouter } from "@/hooks/use-locale-navigation";
import { useFallbackTranslator } from "@/hooks/use-fallback-translator";
import { apiClient } from "@/lib/api/client";
import Link from "@/components/language/link";
import type { AdminCodePool, AdminCodeRow, CodeImportReport, CodeProductOption, WaitingCodeUnit } from "@/lib/esim/admin/codes";

type T = ReturnType<typeof useFallbackTranslator>;

/**
 * Where the page runs: Admin → eSIM → Card codes, or a sub-merchant's own
 * page (/vendor/esim/codes), which calls its own route and links to its own
 * orders. The routes scope everything; this only picks the addresses.
 */
export type CodesArea = "admin" | "vendor";
const AreaContext = createContext<CodesArea>("admin");
function useCodesApi() {
  const area = useContext(AreaContext);
  const endpoint = area === "vendor" ? "/api/esim/vendor/codes" : "/api/esim/admin/codes";
  return {
    area,
    post: <R,>(body: Record<string, unknown>) => apiClient.post<R>(endpoint, body),
    get: <R,>(query: string) => apiClient.get<R>(`${endpoint}?${query}`),
    orderHref: (orderId: string) => (area === "vendor" ? `/vendor/orders/${orderId}` : `/admin/orders/${orderId}`),
  };
}

const fail = (error: unknown) => toast.error(error instanceof Error ? error.message : String(error));

/** Card codes: products sold as codes, their stock, and paid units waiting for a code (admin, or a merchant's own). */
export function EsimCodesAdmin({ area = "admin", ...props }: { area?: CodesArea; pools: AdminCodePool[]; waiting: WaitingCodeUnit[]; canManage: boolean }) {
  return (
    <AreaContext.Provider value={area}>
      <CodesPage {...props} />
    </AreaContext.Provider>
  );
}

function CodesPage({ pools, waiting, canManage }: { pools: AdminCodePool[]; waiting: WaitingCodeUnit[]; canManage: boolean }) {
  const t = useFallbackTranslator(useTranslations());
  const { area, post } = useCodesApi();
  const router = useRouter();
  const [adding, setAdding] = useState(false);
  const [importing, setImporting] = useState<AdminCodePool | null>(null);
  const [editing, setEditing] = useState<AdminCodePool | null>(null);
  const [open, setOpen] = useState<string | null>(pools[0]?.id ?? null);

  return (
    <div className="space-y-6">
      {waiting.length ? <WaitingUnits waiting={waiting} canManage={canManage} t={t} onDone={() => router.refresh()} /> : null}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-4 space-y-0">
          <div>
            <CardTitle className="text-base">{t("admin.esim.codesTitle", "Card codes")}</CardTitle>
            <p className="mt-1 text-sm text-muted-foreground">
              {t("admin.esim.codesHint", "A store product (or one variant) set up here is delivered as codes: once an order is paid, each unit gets one code, emailed and shown on the order. Create the product in Products as a digital product first; the cart refuses more units than codes left.")}
            </p>
            <p className="mt-1 text-sm text-muted-foreground">
              {area === "vendor"
                ? t("admin.esim.codesVendorHint", "Only your own products can be set up. A unit refunded because no code was left (or that you give up on) comes off what you are paid for the order.")
                : t("admin.esim.codesAdminHint", "Only the platform's own products can be set up here; merchants set up theirs on their own Card codes page. Their pools are listed here too, with the merchant's name.")}
            </p>
          </div>
          {canManage ? (
            <Button size="sm" onClick={() => setAdding(true)}>
              <Plus className="h-4 w-4" /> {t("admin.esim.codesAdd", "Set up a product")}
            </Button>
          ) : null}
        </CardHeader>
        <CardContent>
          {pools.length ? (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("admin.esim.codesProduct", "Product")}</TableHead>
                  <TableHead className="text-right">{t("admin.esim.codesAvailable", "On sale")}</TableHead>
                  <TableHead className="text-right">{t("admin.esim.codesSold", "Sold")}</TableHead>
                  <TableHead className="text-right">{t("admin.esim.codesVoid", "Void")}</TableHead>
                  <TableHead>{t("admin.esim.codesSelling", "Selling")}</TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {pools.map((pool) => (
                  <TableRow key={pool.id} className={open === pool.id ? "bg-muted/40" : undefined}>
                    <TableCell>
                      <button type="button" className="text-left font-medium hover:underline" onClick={() => setOpen(pool.id)}>
                        {pool.name}
                      </button>
                      <div className="flex flex-wrap gap-1 pt-1">
                        {pool.seller ? <Badge variant="secondary">{t("admin.esim.codesSeller", "Merchant: {name}", { name: pool.seller })}</Badge> : null}
                        {pool.productMissing ? <Badge variant="destructive">{t("admin.esim.codesProductGone", "Product deleted")}</Badge> : null}
                        {pool.physical ? <Badge variant="outline">{t("admin.esim.codesPhysical", "Ships something: the order is not closed by the codes")}</Badge> : null}
                        {pool.waiting ? <Badge variant="destructive">{t("admin.esim.codesWaitingCount", "{count} waiting", { count: pool.waiting })}</Badge> : null}
                        {pool.lowStockAt > 0 && pool.available <= pool.lowStockAt ? <Badge variant="secondary">{t("admin.esim.codesLow", "Running low")}</Badge> : null}
                      </div>
                    </TableCell>
                    <TableCell className="text-right font-mono">{pool.available}</TableCell>
                    <TableCell className="text-right font-mono">{pool.sold}</TableCell>
                    <TableCell className="text-right font-mono">{pool.void}</TableCell>
                    <TableCell>
                      <Switch
                        checked={pool.active}
                        disabled={!canManage}
                        onCheckedChange={(active) => post({ action: "update", id: pool.id, active }).then(() => router.refresh(), fail)}
                      />
                    </TableCell>
                    <TableCell className="space-x-2 whitespace-nowrap text-right">
                      {canManage ? (
                        <>
                          <Button size="sm" variant="outline" onClick={() => setImporting(pool)}>
                            <Upload className="h-4 w-4" /> {t("admin.esim.codesImport", "Import")}
                          </Button>
                          <Button size="sm" variant="ghost" onClick={() => setEditing(pool)}>
                            {t("common.edit", "Edit")}
                          </Button>
                        </>
                      ) : null}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          ) : (
            <p className="text-sm text-muted-foreground">{t("admin.esim.codesNone", "No product is sold as codes yet.")}</p>
          )}
        </CardContent>
      </Card>
      {open && pools.some((pool) => pool.id === open) ? (
        <CodeList key={open} pool={pools.find((pool) => pool.id === open) as AdminCodePool} canManage={canManage} t={t} onChange={() => router.refresh()} />
      ) : null}
      {adding ? <AddPool t={t} onClose={() => setAdding(false)} onDone={() => router.refresh()} /> : null}
      {importing ? <ImportCodes pool={importing} t={t} onClose={() => setImporting(null)} onDone={() => router.refresh()} /> : null}
      {editing ? <EditPool pool={editing} t={t} onClose={() => setEditing(null)} onDone={() => router.refresh()} /> : null}
    </div>
  );
}

function WaitingUnits({ waiting, canManage, t, onDone }: { waiting: WaitingCodeUnit[]; canManage: boolean; t: T; onDone: () => void }) {
  const { post, orderHref } = useCodesApi();
  const [busy, setBusy] = useState<string | null>(null);
  const giveUp = async (unit: WaitingCodeUnit) => {
    if (!window.confirm(t("admin.esim.codesGiveUpConfirm", "Refund this unit of order {order} instead of waiting for a code?", { order: unit.orderNumber }))) return;
    setBusy(unit.id);
    try {
      await post({ action: "giveUp", id: unit.id });
      toast.success(t("admin.esim.codesGivenUp", "Refunded (store credit; a guest order is refunded by hand)"));
      onDone();
    } catch (error) {
      fail(error);
    } finally {
      setBusy(null);
    }
  };
  return (
    <Card className="border-destructive/50">
      <CardHeader>
        <CardTitle className="text-base">{t("admin.esim.codesWaitingTitle", "Paid, waiting for a code")}</CardTitle>
        <p className="text-sm text-muted-foreground">{t("admin.esim.codesWaitingHint", "These were paid when no code was left. Import codes and they are handed out within a minute, or refund them.")}</p>
      </CardHeader>
      <CardContent>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t("admin.esim.codesOrder", "Order")}</TableHead>
              <TableHead>{t("admin.esim.codesProduct", "Product")}</TableHead>
              <TableHead>{t("admin.esim.codesSince", "Paid")}</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {waiting.map((unit) => (
              <TableRow key={unit.id}>
                <TableCell className="font-mono">
                  <Link className="hover:underline" href={orderHref(unit.orderId)}>{unit.orderNumber}</Link>
                </TableCell>
                <TableCell>{unit.name}</TableCell>
                <TableCell>{new Date(unit.since).toLocaleString()}</TableCell>
                <TableCell className="text-right">
                  {canManage ? (
                    <Button size="sm" variant="outline" disabled={busy === unit.id} onClick={() => giveUp(unit)}>
                      {busy === unit.id ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                      {t("admin.esim.codesGiveUp", "Refund instead")}
                    </Button>
                  ) : null}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}

type CodePage = { rows: AdminCodeRow[]; total: number; page: number; pages: number };

function CodeList({ pool, canManage, t, onChange }: { pool: AdminCodePool; canManage: boolean; t: T; onChange: () => void }) {
  const { post, get, orderHref } = useCodesApi();
  const [status, setStatus] = useState<"all" | "available" | "sold" | "void">("all");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [list, setList] = useState<CodePage | null>(null);
  const [shown, setShown] = useState<Record<string, string>>({});
  const [selected, setSelected] = useState<string[]>([]);

  const load = async () => {
    const params = new URLSearchParams({ pool: pool.id, status, page: String(page) });
    if (search.trim()) params.set("search", search.trim());
    try {
      setList(await get<CodePage>(String(params)));
    } catch (error) {
      fail(error);
    }
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => void load(), [pool.id, status, page, pool.available, pool.void]);

  const reveal = async (id: string) => {
    try {
      const result = await post<{ code: string }>({ action: "reveal", id });
      setShown((current) => ({ ...current, [id]: result.code }));
    } catch (error) {
      fail(error);
    }
  };
  const voidSelected = async () => {
    const reason = window.prompt(t("admin.esim.codesVoidReason", "Why are these codes taken off sale?"));
    if (!reason?.trim()) return;
    try {
      const result = await post<{ voided: number }>({ action: "void", ids: selected, reason: reason.trim() });
      toast.success(t("admin.esim.codesVoided", "{count} codes voided", { count: result.voided }));
      setSelected([]);
      onChange();
      void load();
    } catch (error) {
      fail(error);
    }
  };
  const statusLabel = (value: AdminCodeRow["status"]) =>
    value === "available" ? t("admin.esim.codesAvailable", "On sale") : value === "sold" ? t("admin.esim.codesSold", "Sold") : t("admin.esim.codesVoid", "Void");

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{pool.name}</CardTitle>
        <div className="flex flex-wrap items-end gap-2 pt-2">
          <Select value={status} onValueChange={(value) => { setStatus(value as typeof status); setPage(1); }}>
            <SelectTrigger className="w-40"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{t("admin.esim.codesAll", "All")}</SelectItem>
              <SelectItem value="available">{t("admin.esim.codesAvailable", "On sale")}</SelectItem>
              <SelectItem value="sold">{t("admin.esim.codesSold", "Sold")}</SelectItem>
              <SelectItem value="void">{t("admin.esim.codesVoid", "Void")}</SelectItem>
            </SelectContent>
          </Select>
          <Input
            className="w-64"
            value={search}
            placeholder={t("admin.esim.codesSearch", "Order number, batch or last characters")}
            onChange={(event) => setSearch(event.target.value)}
            onKeyDown={(event) => { if (event.key === "Enter") { setPage(1); void load(); } }}
          />
          {canManage && selected.length ? (
            <Button size="sm" variant="outline" onClick={voidSelected}>
              <Trash2 className="h-4 w-4" /> {t("admin.esim.codesVoidSelected", "Void {count}", { count: selected.length })}
            </Button>
          ) : null}
        </div>
      </CardHeader>
      <CardContent>
        {!list ? (
          <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
        ) : list.rows.length ? (
          <>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-8" />
                  <TableHead>{t("admin.esim.codesCode", "Code")}</TableHead>
                  <TableHead>{t("admin.esim.codesBatch", "Batch")}</TableHead>
                  <TableHead>{t("admin.esim.codesStatus", "Status")}</TableHead>
                  <TableHead>{t("admin.esim.codesOrder", "Order")}</TableHead>
                  <TableHead>{t("admin.esim.codesViewed", "Buyer viewed")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {list.rows.map((row) => (
                  <TableRow key={row.id}>
                    <TableCell>
                      {canManage && row.status === "available" ? (
                        <input
                          type="checkbox"
                          aria-label={row.hint}
                          checked={selected.includes(row.id)}
                          onChange={(event) => setSelected((current) => (event.target.checked ? [...current, row.id] : current.filter((id) => id !== row.id)))}
                        />
                      ) : null}
                    </TableCell>
                    <TableCell className="font-mono">
                      {shown[row.id] ?? row.hint}
                      {canManage && !shown[row.id] ? (
                        <Button size="icon" variant="ghost" className="ms-1 h-7 w-7" title={t("admin.esim.codesReveal", "Show (recorded in the audit log)")} onClick={() => reveal(row.id)}>
                          <Eye className="h-4 w-4" />
                        </Button>
                      ) : null}
                    </TableCell>
                    <TableCell>{row.batch}</TableCell>
                    <TableCell>
                      <Badge variant={row.status === "available" ? "default" : "outline"}>{statusLabel(row.status)}</Badge>
                      {row.voidReason ? <div className="pt-1 text-xs text-muted-foreground">{row.voidReason}</div> : null}
                    </TableCell>
                    <TableCell>
                      {row.orderId ? <Link className="font-mono hover:underline" href={orderHref(row.orderId)}>{row.orderNumber}</Link> : null}
                      {row.soldAt ? <div className="text-xs text-muted-foreground">{new Date(row.soldAt).toLocaleString()}</div> : null}
                    </TableCell>
                    <TableCell className="text-xs">
                      {row.firstViewedAt ? `${new Date(row.firstViewedAt).toLocaleString()} · ×${row.views}` : row.status === "sold" ? t("admin.esim.codesNotViewed", "Not yet (it was emailed)") : ""}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            {list.pages > 1 ? (
              <div className="flex items-center justify-end gap-2 pt-3 text-sm">
                <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage(page - 1)}>‹</Button>
                <span>{page} / {list.pages}</span>
                <Button size="sm" variant="outline" disabled={page >= list.pages} onClick={() => setPage(page + 1)}>›</Button>
              </div>
            ) : null}
          </>
        ) : (
          <p className="text-sm text-muted-foreground">{t("admin.esim.codesEmpty", "No codes here.")}</p>
        )}
      </CardContent>
    </Card>
  );
}

function AddPool({ t, onClose, onDone }: { t: T; onClose: () => void; onDone: () => void }) {
  const { post, get } = useCodesApi();
  const [query, setQuery] = useState("");
  const [options, setOptions] = useState<CodeProductOption[]>([]);
  const [product, setProduct] = useState<CodeProductOption | null>(null);
  const [variant, setVariant] = useState<string>("all");
  const [instructions, setInstructions] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (query.trim().length < 2) return;
    const timer = setTimeout(() => {
      get<CodeProductOption[]>(`products=${encodeURIComponent(query.trim())}`).then(setOptions, fail);
    }, 300);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query]);

  const save = async () => {
    if (!product) return;
    setSaving(true);
    try {
      await post({ action: "create", productId: product.id, variantId: variant === "all" ? null : variant, instructions });
      toast.success(t("admin.esim.saved", "Saved"));
      onDone();
      onClose();
    } catch (error) {
      fail(error);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open onOpenChange={(value) => (value ? null : onClose())}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("admin.esim.codesAdd", "Set up a product")}</DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-2">
            <Label>{t("admin.esim.codesProduct", "Product")}</Label>
            {product ? (
              <div className="flex items-center justify-between rounded-md border px-3 py-2 text-sm">
                <span>{product.name}</span>
                <Button size="sm" variant="ghost" onClick={() => { setProduct(null); setVariant("all"); }}>{t("common.change", "Change")}</Button>
              </div>
            ) : (
              <>
                <Input autoFocus value={query} placeholder={t("admin.esim.codesFind", "Name, slug or SKU")} onChange={(event) => setQuery(event.target.value)} />
                <div className="max-h-56 space-y-1 overflow-y-auto">
                  {options.map((option) => (
                    <button key={option.id} type="button" className="block w-full rounded-md px-3 py-2 text-left text-sm hover:bg-muted" onClick={() => setProduct(option)}>
                      {option.name}
                      <span className="ms-2 text-xs text-muted-foreground">{[option.status, option.physical ? t("admin.esim.codesPhysicalShort", "physical") : null].filter(Boolean).join(" · ")}</span>
                    </button>
                  ))}
                </div>
              </>
            )}
            {product?.physical ? <p className="text-xs text-destructive">{t("admin.esim.codesPhysicalWarn", "This is a physical product: the buyer is asked for a delivery address and the order waits to be shipped. Make it a digital product if only the code is delivered.")}</p> : null}
          </div>
          {product && product.variants.length ? (
            <div className="space-y-2">
              <Label>{t("admin.esim.codesVariant", "Variant")}</Label>
              <Select value={variant} onValueChange={setVariant}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">{t("admin.esim.codesAllVariants", "All variants (one stock)")}</SelectItem>
                  {product.variants.map((entry) => <SelectItem key={entry.id} value={entry.id}>{entry.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          ) : null}
          <div className="space-y-2">
            <Label>{t("admin.esim.codesInstructions", "How to use the code (shown with it)")}</Label>
            <Textarea rows={3} maxLength={2000} value={instructions} onChange={(event) => setInstructions(event.target.value)} />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>{t("common.cancel", "Cancel")}</Button>
          <Button disabled={!product || saving} onClick={save}>
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
            {t("common.save", "Save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function EditPool({ pool, t, onClose, onDone }: { pool: AdminCodePool; t: T; onClose: () => void; onDone: () => void }) {
  const { post } = useCodesApi();
  const [instructions, setInstructions] = useState(pool.instructions);
  const [lowStockAt, setLowStockAt] = useState(String(pool.lowStockAt));
  const [saving, setSaving] = useState(false);
  const save = async () => {
    setSaving(true);
    try {
      await post({ action: "update", id: pool.id, instructions, lowStockAt: Math.max(0, Math.floor(Number(lowStockAt) || 0)) });
      toast.success(t("admin.esim.saved", "Saved"));
      onDone();
      onClose();
    } catch (error) {
      fail(error);
    } finally {
      setSaving(false);
    }
  };
  const remove = async () => {
    if (!window.confirm(t("admin.esim.codesDeleteConfirm", "Remove {name} and its unsold codes? This cannot be undone.", { name: pool.name }))) return;
    try {
      await post({ action: "delete", id: pool.id });
      onDone();
      onClose();
    } catch (error) {
      fail(error);
    }
  };
  return (
    <Dialog open onOpenChange={(value) => (value ? null : onClose())}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{pool.name}</DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-2">
            <Label>{t("admin.esim.codesInstructions", "How to use the code (shown with it)")}</Label>
            <Textarea rows={4} maxLength={2000} value={instructions} onChange={(event) => setInstructions(event.target.value)} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="codes-low">{t("admin.esim.codesLowAt", "Tell me when this many are left (0 = never)")}</Label>
            <Input id="codes-low" type="number" min={0} className="w-32" value={lowStockAt} onChange={(event) => setLowStockAt(event.target.value)} />
          </div>
        </div>
        <DialogFooter className="sm:justify-between">
          <Button variant="ghost" className="text-destructive" disabled={pool.sold > 0} onClick={remove}>
            <Trash2 className="h-4 w-4" /> {t("admin.esim.codesDelete", "Remove")}
          </Button>
          <div className="flex gap-2">
            <Button variant="outline" onClick={onClose}>{t("common.cancel", "Cancel")}</Button>
            <Button disabled={saving} onClick={save}>
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              {t("common.save", "Save")}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ImportCodes({ pool, t, onClose, onDone }: { pool: AdminCodePool; t: T; onClose: () => void; onDone: () => void }) {
  const { post } = useCodesApi();
  const [text, setText] = useState("");
  const [batch, setBatch] = useState("");
  const [check, setCheck] = useState<CodeImportReport | null>(null);
  const [busy, setBusy] = useState(false);

  const run = async (dryRun: boolean) => {
    setBusy(true);
    try {
      const report = await post<CodeImportReport>({ action: "import", id: pool.id, text, batch: batch || undefined, dryRun });
      if (dryRun) {
        setCheck(report);
      } else {
        toast.success(t("admin.esim.codesImported", "{added} codes added, {existing} already there", { added: report.added, existing: report.existing }));
        onDone();
        onClose();
      }
    } catch (error) {
      fail(error);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={(value) => (value ? null : onClose())}>
      <DialogContent className="flex max-h-[90vh] max-w-2xl flex-col">
        <DialogHeader>
          <DialogTitle>{t("admin.esim.codesImportTitle", "Import codes: {name}", { name: pool.name })}</DialogTitle>
        </DialogHeader>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto">
          <p className="text-sm text-muted-foreground">{t("admin.esim.codesImportHint", "One code per line, as the buyer should get it (a card number and password can share a line). Codes already in this product's stock are skipped.")}</p>
          <Textarea rows={10} className="font-mono text-sm" value={text} onChange={(event) => { setText(event.target.value); setCheck(null); }} />
          <div className="space-y-2">
            <Label htmlFor="codes-batch">{t("admin.esim.codesBatch", "Batch")}</Label>
            <Input id="codes-batch" className="w-64" maxLength={80} value={batch} placeholder={new Date().toISOString().slice(0, 10)} onChange={(event) => setBatch(event.target.value)} />
          </div>
          {check ? (
            <div className="rounded-md border p-3 text-sm">
              {t("admin.esim.codesCheck", "{added} new, {existing} already in stock, {repeated} repeated in the paste, {tooLong} too long", {
                added: check.added,
                existing: check.existing,
                repeated: check.repeated.length,
                tooLong: check.tooLong.length,
              })}
              {check.tooLong.length ? <div className="text-xs text-destructive">{t("admin.esim.codesLines", "Lines: {lines}", { lines: check.tooLong.slice(0, 20).join(", ") })}</div> : null}
            </div>
          ) : null}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>{t("common.cancel", "Cancel")}</Button>
          <Button variant="outline" disabled={!text.trim() || busy} onClick={() => run(true)}>{t("admin.esim.codesCheckButton", "Check")}</Button>
          <Button disabled={!text.trim() || busy || (check !== null && check.added === 0)} onClick={() => run(false)}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
            {t("admin.esim.codesImport", "Import")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
