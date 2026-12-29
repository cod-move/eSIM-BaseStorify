"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { toast } from "@/components/ui/toast-notification";
import { useRouter } from "@/hooks/use-locale-navigation";
import { useFallbackTranslator } from "@/hooks/use-fallback-translator";
import { apiClient } from "@/lib/api/client";
import { parsePercentBp, type CashbackSettings } from "@/lib/esim/wallet/cashback-rules";

/** Cashback for paying with the balance: on/off and the percentage, typed as 5 or 2.5 and stored in basis points. */
export function EsimCashbackSettingsCard({ settings, canManage }: { settings: CashbackSettings; canManage: boolean }) {
  const t = useFallbackTranslator(useTranslations());
  const router = useRouter();
  const [enabled, setEnabled] = useState(settings.enabled);
  const [percent, setPercent] = useState(String(settings.percentBp / 100));
  const [saving, setSaving] = useState(false);
  const percentBp = parsePercentBp(percent);
  const changed = enabled !== settings.enabled || percentBp !== settings.percentBp;

  async function save() {
    if (percentBp === null) return;
    setSaving(true);
    try {
      await apiClient.post("/api/esim/admin/cashback", { enabled, percentBp });
      toast.success(t("admin.esim.saved", "Saved"));
      router.refresh();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-4 space-y-0">
        <div>
          <CardTitle className="text-base">{t("admin.esim.cashbackTitle", "Balance cashback")}</CardTitle>
          <p className="text-sm text-muted-foreground">
            {t("admin.esim.cashbackHint", "What the balance pays for the store's own eSIMs earns this share back: plans, eSIM top-ups and number eSIMs. Sellers' products and number top-ups earn nothing.")}
          </p>
        </div>
        <Switch checked={enabled} disabled={!canManage} onCheckedChange={setEnabled} aria-label={t("admin.esim.cashbackEnabled", "Enable balance cashback")} />
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="space-y-1.5">
          <Label htmlFor="cashback-percent">{t("admin.esim.cashbackPercent", "Cashback %")}</Label>
          <Input
            id="cashback-percent"
            inputMode="decimal"
            className="w-24"
            disabled={!canManage}
            value={percent}
            aria-invalid={percentBp === null}
            onChange={(event) => setPercent(event.target.value)}
          />
          {percentBp === null ? <p className="text-xs text-destructive">{t("admin.esim.cashbackRange", "Enter 0.01 to 50")}</p> : null}
        </div>
        {canManage ? (
          <Button size="sm" onClick={save} disabled={!changed || percentBp === null || saving}>
            {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
            {t("common.save", "Save")}
          </Button>
        ) : null}
      </CardContent>
    </Card>
  );
}
