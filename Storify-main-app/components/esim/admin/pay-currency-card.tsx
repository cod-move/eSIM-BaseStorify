"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { toast } from "@/components/ui/toast-notification";
import { useRouter } from "@/hooks/use-locale-navigation";
import { useFallbackTranslator } from "@/hooks/use-fallback-translator";
import { apiClient } from "@/lib/api/client";
import type { PayCurrencySettings } from "@/lib/esim/payments/pay-currency";
import type { PayCurrencyAdminRow } from "@/lib/esim/payments/pay-currency-service";

/**
 * Paying in another currency: which currencies checkout offers besides USD,
 * which is selected first, and the markup on the converted amount. Orders,
 * balances and the books stay in USD; only what the gateway charges changes.
 */
export function EsimPayCurrencyCard({ settings, rows, canManage }: { settings: PayCurrencySettings; rows: PayCurrencyAdminRow[]; canManage: boolean }) {
  const t = useFallbackTranslator(useTranslations());
  const router = useRouter();
  const [value, setValue] = useState(settings);
  const [saving, setSaving] = useState(false);
  const changed = JSON.stringify(value) !== JSON.stringify(settings);

  async function save() {
    setSaving(true);
    try {
      await apiClient.post("/api/esim/admin/pay-currency", value);
      toast.success(t("admin.esim.saved", "Saved"));
      router.refresh();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setSaving(false);
    }
  }

  function toggle(code: string, on: boolean) {
    const enabled = on ? [...value.enabled, code] : value.enabled.filter((item) => item !== code);
    setValue({ ...value, enabled, defaultCurrency: enabled.includes(value.defaultCurrency) ? value.defaultCurrency : "USD" });
  }

  // The rate shown follows the markup being edited, not only the saved one.
  const rescale = (perUsd: number | null) => (perUsd === null ? null : (perUsd / (1 + settings.markupPercent / 100)) * (1 + value.markupPercent / 100));

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{t("admin.esim.payCurrencyTitle", "Payment currencies")}</CardTitle>
        <p className="text-sm text-muted-foreground">
          {t(
            "admin.esim.payCurrencyHint",
            "Shoppers can pay through the eSIM payment gateways in these currencies too. The amount is converted at the exchange rate above plus the markup, and the rate is kept with the payment. Orders, balances, refunds to balance and reports stay in USD. Crypto gateways always take USD.",
          )}
        </p>
      </CardHeader>
      <CardContent className="space-y-4">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-10" />
              <TableHead>{t("admin.esim.payCurrencyCode", "Currency")}</TableHead>
              <TableHead className="text-right">{t("admin.esim.payCurrencyRate", "1 USD =")}</TableHead>
              <TableHead>{t("admin.esim.payCurrencyMethods", "Gateways that take it")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => {
              const perUsd = rescale(row.perUsd);
              return (
                <TableRow key={row.code}>
                  <TableCell>
                    <Checkbox
                      checked={value.enabled.includes(row.code)}
                      disabled={!canManage || perUsd === null}
                      onCheckedChange={(on) => toggle(row.code, on === true)}
                      aria-label={row.code}
                    />
                  </TableCell>
                  <TableCell className="font-medium">{row.code}</TableCell>
                  <TableCell className="text-right tabular-nums">
                    {perUsd === null ? <span className="text-destructive">{t("admin.esim.noRate", "Missing")}</span> : perUsd.toFixed(4)}
                  </TableCell>
                  <TableCell className="text-sm text-muted-foreground">
                    {row.methods.length ? row.methods.join(", ") : t("admin.esim.payCurrencyNoMethod", "None of the gateways switched on")}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
        <div className="flex flex-wrap items-end gap-4">
          <div className="space-y-1.5">
            <Label>{t("admin.esim.payCurrencyDefault", "Selected first at checkout")}</Label>
            <Select value={value.defaultCurrency} disabled={!canManage} onValueChange={(defaultCurrency) => setValue({ ...value, defaultCurrency })}>
              <SelectTrigger className="w-32">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {["USD", ...value.enabled].map((code) => (
                  <SelectItem key={code} value={code}>
                    {code}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="pay-currency-markup">{t("admin.esim.payCurrencyMarkup", "Conversion markup %")}</Label>
            <Input
              id="pay-currency-markup"
              type="number"
              min={0}
              max={20}
              step="0.1"
              className="w-24"
              disabled={!canManage}
              value={value.markupPercent}
              onChange={(event) => setValue({ ...value, markupPercent: Math.max(0, Math.min(20, Number(event.target.value) || 0)) })}
            />
          </div>
          {canManage ? (
            <Button size="sm" onClick={save} disabled={!changed || saving}>
              {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
              {t("common.save", "Save")}
            </Button>
          ) : null}
        </div>
      </CardContent>
    </Card>
  );
}
