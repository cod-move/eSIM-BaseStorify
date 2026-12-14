"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Loader2, QrCode } from "lucide-react";
import Link from "@/components/language/link";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { CopyValue } from "@/components/esim/esim-actions";
import { useFallbackTranslator } from "@/hooks/use-fallback-translator";

interface InstallQr {
  qr: string | null;
  lpa: string | null;
  smdpAddress: string | null;
  matchingId: string | null;
  links: { ios: string; android: string } | null;
  installed: boolean;
}

/**
 * The QR icon on a "My eSIMs" row: opens the install QR code of that eSIM or
 * number, fetched only when opened, so the list page carries no activation
 * codes. Sits above the row's link (relative z-10), not inside it.
 */
export function InstallQrButton({ kind, id, title, detailHref }: { kind: "esim" | "number"; id: string; title: string; detailHref: string }) {
  const t = useFallbackTranslator(useTranslations());
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<InstallQr | null>(null);
  const [failed, setFailed] = useState(false);

  const load = async () => {
    setFailed(false);
    try {
      const response = await fetch(`/api/esim/me/${kind === "esim" ? "esims" : "numbers"}/${id}/qr`, { cache: "no-store" });
      const body = (await response.json().catch(() => null)) as {
        data?: InstallQr;
      } | null;
      if (!response.ok || !body?.data) throw new Error("qr failed");
      setData(body.data);
    } catch {
      setFailed(true);
    }
  };

  const onOpenChange = (next: boolean) => {
    setOpen(next);
    if (next && !data) void load();
  };

  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="relative z-10 h-9 w-9 shrink-0 text-muted-foreground hover:text-foreground"
        aria-label={t("esim.account.showQr", "Install QR code")}
        title={t("esim.account.showQr", "Install QR code")}
        onClick={() => onOpenChange(true)}
      >
        <QrCode className="h-5 w-5" />
      </Button>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t("esim.account.showQr", "Install QR code")}</DialogTitle>
            <DialogDescription className="break-all">{title}</DialogDescription>
          </DialogHeader>
          {failed ? (
            <div className="space-y-3 text-sm">
              <p className="text-destructive">{t("esim.account.qrFailed", "Could not load the QR code. Try again.")}</p>
              <Button type="button" variant="outline" size="sm" onClick={() => void load()}>
                {t("esim.account.retry", "Try again")}
              </Button>
            </div>
          ) : !data ? (
            <div className="flex justify-center py-10">
              <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
            </div>
          ) : !data.qr ? (
            <p className="text-sm text-muted-foreground">{t("esim.account.qrNone", "There is no install code for this one yet.")}</p>
          ) : (
            <div className="space-y-4">
              <p className="text-sm text-muted-foreground">
                {data.installed
                  ? t("esim.account.alreadyInstalled", "This eSIM appears to be installed already. A QR code can usually be installed only once.")
                  : t(
                      "esim.account.installHint",
                      "Install before you travel while you have Wi-Fi. Scan the QR code from another screen, or tap the link on the phone that will use the eSIM.",
                    )}
              </p>
              {/* eslint-disable-next-line @next/next/no-img-element -- a data URL drawn per request; next/image adds nothing */}
              <img
                src={data.qr}
                alt={t("esim.account.qrAlt", "eSIM QR code")}
                width={240}
                height={240}
                className="mx-auto h-60 w-60 rounded-md border bg-white p-2"
              />
              {data.links ? (
                <div className="flex flex-wrap justify-center gap-2">
                  <a href={data.links.ios} className="rounded-md border px-3 py-2 text-sm font-medium hover:bg-muted">
                    {t("esim.account.installIos", "Install on iPhone")}
                  </a>
                  <a href={data.links.android} className="rounded-md border px-3 py-2 text-sm font-medium hover:bg-muted">
                    {t("esim.account.installAndroid", "Install on Android")}
                  </a>
                </div>
              ) : null}
              <div className="space-y-2">
                {data.smdpAddress ? <CopyValue label={t("esim.account.smdp", "SM-DP+ address")} value={data.smdpAddress} /> : null}
                {data.matchingId ? <CopyValue label={t("esim.account.activationCode", "Activation code")} value={data.matchingId} /> : null}
                {data.lpa ? <CopyValue label={t("esim.account.lpaCode", "Full LPA code")} value={data.lpa} /> : null}
              </div>
            </div>
          )}
          <Link href={detailHref} className="text-center text-sm font-medium text-primary hover:underline">
            {t("esim.account.details", "Details")} →
          </Link>
        </DialogContent>
      </Dialog>
    </>
  );
}
