"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { AlertTriangle, Loader2, QrCode } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { toast } from "@/components/ui/toast-notification";
import { useFallbackTranslator } from "@/hooks/use-fallback-translator";
import { useRouter } from "@/hooks/use-locale-navigation";
import { apiClient } from "@/lib/api/client";
import { formatAmount } from "@/lib/esim/numbers/line";
import { cn } from "@/lib/utils";

export interface QrRequestView {
  feeMinor: number;
  currency: string;
  /** The latest request: its state and when. */
  latest: { state: string; createdAt: string; note: string | null } | null;
}

/** A request still being worked on. */
const OPEN = ["queued", "charging", "pending", "refunding", "manual"];

/**
 * A new QR code for a number, at the foot of its Install tab: the fee comes
 * off the number's credit, and a person makes the code within about an hour.
 */
export function NumberQrRequestCard({ numberId, title, qr, blocked }: { numberId: string; title: string; qr: QrRequestView; blocked: boolean }) {
  const t = useFallbackTranslator(useTranslations());
  const router = useRouter();
  const [asking, setAsking] = useState(false);
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const waiting = qr.latest !== null && OPEN.includes(qr.latest.state);

  function ask() {
    setKey(crypto.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`);
    setAsking(true);
  }

  async function submit() {
    setBusy(true);
    try {
      const answer = await apiClient.post<{ message: string | null }>(`/api/esim/me/numbers/${numberId}/qr`, { key });
      toast.success(answer.message ?? t("esim.manage.qrRequested", "Requested. The new QR code usually takes about an hour."));
      setAsking(false);
      router.refresh();
    } catch (error) {
      toast.error(error instanceof Error && error.message ? error.message : t("esim.services.failed", "The change could not be made"));
    } finally {
      setBusy(false);
    }
  }

  const stateText = (state: string) =>
    ({
      queued: t("esim.manage.qrCharging", "Taking the fee…"),
      charging: t("esim.manage.qrCharging", "Taking the fee…"),
      pending: t("esim.manage.qrPending", "Being made; usually about an hour"),
      refunding: t("esim.manage.qrRefunding", "Declined; the fee is going back on the number"),
      manual: t("esim.manage.qrManual", "We are checking this request"),
      completed: t("esim.manage.qrCompleted", "Done: the QR code above is the new one"),
      rejected: t("esim.manage.qrRejected", "Declined; the fee went back on the number"),
      failed: t("esim.manage.qrFailed", "Not made: the fee could not be taken"),
    })[state] ?? state;

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-4 space-y-0">
        <CardTitle className="flex items-center gap-2 text-base">
          <QrCode className="h-4 w-4 text-muted-foreground" />
          {t("esim.manage.qr", "New QR code")}
        </CardTitle>
        <span className="text-xs text-muted-foreground">{qr.feeMinor > 0 ? formatAmount(qr.feeMinor, qr.currency) : t("esim.manage.free", "Free")}</span>
      </CardHeader>
      <CardContent className="space-y-3">
        <p className="text-sm text-muted-foreground">
          {t(
            "esim.manage.qrHint",
            "For a QR code that is lost or will not scan. To move to another phone you do not need one: delete the eSIM on the old phone while on Wi-Fi, wait 10 minutes, then scan the same code. (Each QR code can be used up to 10 times in total.)",
          )}
        </p>
        {qr.latest ? (
          <p className={cn("text-xs", waiting ? "text-primary" : "text-muted-foreground")}>
            {stateText(qr.latest.state)}
            {qr.latest.note ? ` — ${qr.latest.note}` : ""}
          </p>
        ) : null}
        <Button size="sm" variant="outline" onClick={ask} disabled={blocked || waiting}>
          {t("esim.manage.qrRequest", "Request a new QR code")}
        </Button>
      </CardContent>

      <Dialog open={asking} onOpenChange={setAsking}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("esim.manage.qrRequest", "Request a new QR code")}</DialogTitle>
            <DialogDescription>{title}</DialogDescription>
          </DialogHeader>
          <div className="space-y-2 text-sm">
            <div className="flex items-start gap-2 rounded-md bg-amber-50 p-3 text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{t("esim.manage.qrWarning", "The current QR code stops working once the new one is made. Ask only if scanning the old one failed.")}</span>
            </div>
            {qr.feeMinor > 0 ? (
              <p className="text-muted-foreground">
                {t("esim.manage.qrFee", "{fee} comes off this number's credit; it must keep more than nothing after it.", {
                  fee: formatAmount(qr.feeMinor, qr.currency),
                })}
              </p>
            ) : null}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAsking(false)}>
              {t("common.cancel", "Cancel")}
            </Button>
            <Button onClick={() => void submit()} disabled={busy}>
              {busy ? <Loader2 className="me-2 h-4 w-4 animate-spin" /> : null}
              {t("esim.manage.qrRequest", "Request a new QR code")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
