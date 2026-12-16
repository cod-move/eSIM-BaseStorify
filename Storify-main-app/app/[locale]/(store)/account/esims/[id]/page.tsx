import QRCode from "qrcode";
import { notFound } from "next/navigation";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { ChevronLeft } from "lucide-react";
import { PendingLinkButton } from "@/components/esim/pending-link-button";
import { SupportLink } from "@/components/esim/support-link";
import Link from "@/components/language/link";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { connectDB } from "@/lib/db";
import { getAccountSession } from "@/lib/customers/account-data";
import { getCustomerEsimFresh } from "@/lib/esim/account/esims";
import { formatBytes, remainingPercent } from "@/lib/esim/account/display";
import { installLinks } from "@/lib/esim/fulfillment/install-links";
import { EsimStatusBadge, UsageBar } from "@/components/esim/esim-status-badge";
import { CancelEsimButton, CopyValue, DeleteEsimButton, RefreshUsageButton, RemarkEditor } from "@/components/esim/esim-actions";
import { shopperCancelOffer } from "@/lib/esim/cancel/service";
import { esimTopupStatus } from "@/lib/esim/topup/offers";
import { REFUSAL_TEXT } from "@/lib/esim/topup/eligibility";
import { TOPUP_STATUS_TEXT, listEsimTopups } from "@/lib/esim/topup/history";
import { formatStorePrice } from "@/lib/esim/topup/format";
import { esimCoverage } from "@/lib/esim/account/coverage";
import { Flag } from "@/components/esim/flag";

const PACKAGE_STATUS_TEXT = { new: "Not started", active: "In use", depleted: "Used up", expired: "Expired" } as const;

interface PageProps {
  params: Promise<{ locale: string; id: string }>;
}

/**
 * One eSIM (USR-02/03/04, TOP-06): how much is left, how to install it, its
 * details, and topping it up with the top-ups bought so far. The QR code is drawn here on the server from the activation code;
 * the page is only ever rendered for the eSIM's owner.
 */
export default async function AccountEsimPage({ params }: PageProps) {
  const { locale, id } = await params;
  setRequestLocale(locale);
  const t = await getTranslations();
  const tr = (key: string, fallback: string, values?: Record<string, string | number>) =>
    t.has(key) ? t(key, values) : fallback.replace(/\{(\w+)\}/g, (_, name) => String(values?.[name] ?? ""));
  const session = await getAccountSession();
  if (!session) notFound();
  await connectDB();
  const esim = await getCustomerEsimFresh(session.user.id, id);
  if (!esim) notFound();
  const [topup, topups, cancel, coverage] = await Promise.all([
    esimTopupStatus(session.user.id, id),
    listEsimTopups(session.user.id, id),
    shopperCancelOffer(session.user.id, id),
    esimCoverage(session.user.id, id, locale),
  ]);
  const noOperators = coverage.every((country) => country.operators.length === 0);

  const date = new Intl.DateTimeFormat(locale, { dateStyle: "medium" });
  const dateTime = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" });
  const code = esim.installation.activationCode;
  const qr = code ? await QRCode.toDataURL(code, { width: 320, margin: 2, errorCorrectionLevel: "M" }) : null;
  const links = installLinks(code);
  // The whole LPA string, for phones that take it pasted in one piece.
  const { smdpAddress, matchingId } = esim.installation;
  const lpa = code?.startsWith("LPA:") ? code : smdpAddress && matchingId ? `LPA:1$${smdpAddress}$${matchingId}` : null;
  const percent = remainingPercent(esim.usage?.totalBytes, esim.usage?.remainingBytes);
  const unlimited = esim.dataType !== "total" && esim.dataType !== "lifetime";
  // The plan and each add-on on their own, when the supplier lists them (USR-04).
  const packages = esim.usage?.packages ?? [];
  const vpn = esim.bundles.find((bundle) => bundle.type === "vpn");
  const row = (label: string, value: string | null | undefined) =>
    value ? (
      <div className="flex justify-between gap-4 py-1.5 text-sm">
        <span className="text-muted-foreground">{label}</span>
        <span className="text-end">{value}</span>
      </div>
    ) : null;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link href="/account/esims" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
          <ChevronLeft className="h-4 w-4 rtl:rotate-180" />
          {tr("esim.account.back", "My eSIMs")}
        </Link>
        <SupportLink query={`esim=${esim.id}`} label={tr("esim.support.title", "Contact support")} />
      </div>

      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-xl font-bold sm:text-2xl">
            {esim.emoji ? `${esim.emoji} ` : ""}
            {esim.planName}
          </h1>
          <EsimStatusBadge display={esim.display} label={tr(`esim.status.${esim.display.status}`, esim.display.label)} />
        </div>
        <RemarkEditor esimId={esim.id} remark={esim.remark} />
      </div>

      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-4 space-y-0">
          <CardTitle className="text-base">{tr("esim.account.usage", "Data")}</CardTitle>
          {esim.display.status !== "failed" && esim.display.status !== "issuing" ? <RefreshUsageButton esimId={esim.id} /> : null}
          {cancel?.allowed ? (
            <CancelEsimButton
              esimId={esim.id}
              refund={formatStorePrice(cancel.refundMinor, locale)}
              fee={formatStorePrice(cancel.feeMinor, locale)}
              toBalance={cancel.refundTo === "balance"}
            />
          ) : null}
        </CardHeader>
        <CardContent className="space-y-3">
          {percent !== null ? (
            <>
              <UsageBar percent={percent} />
              <div className="flex justify-between text-sm">
                <span>{tr("esim.account.left", "{amount} left", { amount: formatBytes(esim.usage?.remainingBytes) })}</span>
                <span className="text-muted-foreground">
                  {tr("esim.account.ofTotal", "of {amount}", { amount: formatBytes(esim.usage?.totalBytes) })}
                </span>
              </div>
            </>
          ) : (
            <p className="text-sm text-muted-foreground">
              {unlimited
                ? tr("esim.account.unlimitedUsage", "Unlimited plan — no total to count down.")
                : tr("esim.account.noUsageYet", "Usage appears once the eSIM is used. Refresh to check.")}
            </p>
          )}
          {row(tr("esim.account.expiresAt", "Valid until"), esim.expiresAt ? dateTime.format(esim.expiresAt) : null)}
          {row(tr("esim.account.updatedAt", "Last updated"), esim.lastUsageUpdateAt ? dateTime.format(esim.lastUsageUpdateAt) : null)}
          {esim.usage?.stale ? (
            <p className="text-xs text-muted-foreground">{tr("esim.account.stale", "The network may report usage with a delay.")}</p>
          ) : null}
          {packages.length > 1 ? (
            <div className="space-y-2 border-t pt-3">
              <p className="text-sm font-medium">{tr("esim.account.packages", "Data packages")}</p>
              {packages.map((pkg, index) => {
                const left = pkg.totalBytes ? Math.max(pkg.totalBytes - pkg.usedBytes, 0) : null;
                return (
                  <div key={index} className="space-y-1.5 rounded-lg border p-3">
                    <div className="flex items-start justify-between gap-3 text-sm">
                      <span className="font-medium">{pkg.name || tr("esim.account.usage", "Data")}</span>
                      <span className="shrink-0 text-xs text-muted-foreground">{tr(`esim.account.packageStatus.${pkg.status}`, PACKAGE_STATUS_TEXT[pkg.status])}</span>
                    </div>
                    {pkg.totalBytes && left !== null ? (
                      <>
                        <UsageBar percent={remainingPercent(pkg.totalBytes, left) ?? 0} />
                        <div className="flex justify-between text-xs">
                          <span>{tr("esim.account.left", "{amount} left", { amount: formatBytes(left) })}</span>
                          <span className="text-muted-foreground">{tr("esim.account.ofTotal", "of {amount}", { amount: formatBytes(pkg.totalBytes) })}</span>
                        </div>
                      </>
                    ) : (
                      <p className="text-xs">{tr("esim.account.packageUsed", "{amount} used", { amount: formatBytes(pkg.usedBytes) })}</p>
                    )}
                    <p className="text-xs text-muted-foreground">
                      {pkg.activatedAt
                        ? tr("esim.account.packageDates", "{start} – {end}", {
                            start: date.format(pkg.activatedAt),
                            end: pkg.expiresAt ? date.format(pkg.expiresAt) : "…",
                          })
                        : tr("esim.account.packageNotStarted", "Not started yet")}
                    </p>
                  </div>
                );
              })}
            </div>
          ) : null}
        </CardContent>
      </Card>

      {code ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">{tr("esim.account.install", "Install")}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {esim.display.canInstall ? (
              <p className="text-sm text-muted-foreground">
                {tr(
                  "esim.account.installHint",
                  "Install before you travel while you have Wi-Fi. Scan the QR code from another screen, or tap the link on the phone that will use the eSIM.",
                )}
              </p>
            ) : (
              <p className="text-sm text-muted-foreground">
                {tr("esim.account.alreadyInstalled", "This eSIM appears to be installed already. A QR code can usually be installed only once.")}
              </p>
            )}
            <div className="flex flex-col gap-6 sm:flex-row">
              {qr ? (
                // eslint-disable-next-line @next/next/no-img-element -- a data URL drawn per request; next/image adds nothing
                <img src={qr} alt={tr("esim.account.qrAlt", "eSIM QR code")} width={200} height={200} className="h-[200px] w-[200px] self-center rounded-md border bg-white p-2" />
              ) : null}
              <div className="flex-1 space-y-2">
                {links ? (
                  <div className="flex flex-wrap gap-2">
                    <a href={links.ios} className="rounded-md border px-3 py-2 text-sm font-medium hover:bg-muted">
                      {tr("esim.account.installIos", "Install on iPhone")}
                    </a>
                    <a href={links.android} className="rounded-md border px-3 py-2 text-sm font-medium hover:bg-muted">
                      {tr("esim.account.installAndroid", "Install on Android")}
                    </a>
                  </div>
                ) : null}
                {esim.installation.smdpAddress ? <CopyValue label={tr("esim.account.smdp", "SM-DP+ address")} value={esim.installation.smdpAddress} /> : null}
                {esim.installation.matchingId ? <CopyValue label={tr("esim.account.activationCode", "Activation code")} value={esim.installation.matchingId} /> : null}
                {lpa ? <CopyValue label={tr("esim.account.lpaCode", "Full LPA code")} value={lpa} /> : null}
                {esim.installation.apn ? <CopyValue label="APN" value={esim.installation.apn} /> : null}
              </div>
            </div>
          </CardContent>
        </Card>
      ) : null}

      {topup?.supported || topups.length ? (
        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-4 space-y-0">
            <CardTitle className="text-base">{tr("esim.topup.section", "Top up")}</CardTitle>
            {topup?.eligibility.ok ? (
              <PendingLinkButton href={`/account/esims/${esim.id}/topup`}>{tr("esim.topup.cta", "Add data")}</PendingLinkButton>
            ) : null}
          </CardHeader>
          <CardContent className="space-y-3">
            {topup && !topup.eligibility.ok && topup.supported ? (
              <p className="text-sm text-muted-foreground">
                {tr(`esim.topup.refusal.${topup.eligibility.reason}`, REFUSAL_TEXT[topup.eligibility.reason])}
              </p>
            ) : null}
            {topup?.eligibility.ok && !topups.length ? (
              <p className="text-sm text-muted-foreground">
                {tr("esim.topup.hint", "Running low? Add data to this eSIM — nothing new to install.")}
              </p>
            ) : null}
            {topups.length ? (
              <div className="divide-y">
                {topups.map((entry) => (
                  <div key={entry.id} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-2 text-sm">
                    <div>
                      <div className="font-medium">{entry.name}</div>
                      <div className="text-xs text-muted-foreground">
                        {date.format(entry.createdAt)} · {tr("esim.account.order", "Order {number}", { number: entry.orderNumber })}
                      </div>
                    </div>
                    <div className="text-end">
                      <div>{formatStorePrice(entry.priceMinor, locale)}</div>
                      <div className={`text-xs ${entry.status === "failed" ? "text-destructive" : "text-muted-foreground"}`}>
                        {tr(`esim.topup.status.${entry.status}`, TOPUP_STATUS_TEXT[entry.status])}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            ) : null}
          </CardContent>
        </Card>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">{tr("esim.account.details", "Details")}</CardTitle>
        </CardHeader>
        <CardContent className="divide-y">
          {row(tr("esim.account.orderNumber", "Order"), esim.orderNumber)}
          {row("ICCID", esim.iccid)}
          {/* No ICCID from the supplier (Stellar masks it): its SIM id tells two eSIMs of one plan apart. */}
          {esim.iccid ? null : row("SIM ID", esim.simId)}
          {row(tr("esim.account.plan", "Plan"), [esim.dataLabel, esim.validityDays ? tr("esim.account.days", "{count} days", { count: esim.validityDays }) : ""].filter(Boolean).join(" · "))}
          {row(tr("esim.account.issuedAt", "Issued"), esim.fulfilledAt ? date.format(esim.fulfilledAt) : null)}
          {row(tr("esim.account.installBefore", "Install before"), esim.display.canInstall && esim.activationDeadline ? date.format(esim.activationDeadline) : null)}
          {row(tr("esim.account.topupBefore", "Top up before"), esim.topupDeadline ? date.format(esim.topupDeadline) : null)}
          {vpn ? row(tr("esim.account.vpn", "VPN included"), [vpn.accountNumber, vpn.expiresAt ? date.format(vpn.expiresAt) : null].filter(Boolean).join(" · ") || "✓") : null}
        </CardContent>
      </Card>

      {coverage.length ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">
              {tr("esim.plans.coverageTitle", "Coverage and networks")}
              <span className="ms-2 text-sm font-normal text-muted-foreground">
                {tr("esim.account.coverageCount", "{count} countries", { count: coverage.length })}
              </span>
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {noOperators ? (
              <p className="text-sm text-muted-foreground">
                {tr("esim.coverage.operatorUnknown", "Not provided by the supplier. Once installed, the eSIM connects to a local operator automatically.")}
              </p>
            ) : null}
            <details open={coverage.length <= 12} className="group">
              {coverage.length > 12 ? (
                <summary className="cursor-pointer text-sm text-primary">{tr("esim.account.coverageShow", "Show all countries")}</summary>
              ) : null}
              <ul className="mt-2 divide-y">
                {coverage.map((country) => (
                  <li key={country.code} className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1 py-2 text-sm">
                    <span className="inline-flex items-center gap-2 font-medium">
                      <Flag code={country.code} className="h-4 w-6 rounded-sm" />
                      {country.name}
                    </span>
                    {country.operators.length ? (
                      <span className="text-end text-muted-foreground">
                        {country.operators.map((entry) => (entry.network ? `${entry.operator} (${entry.network})` : entry.operator)).join(" · ")}
                      </span>
                    ) : null}
                  </li>
                ))}
              </ul>
            </details>
          </CardContent>
        </Card>
      ) : null}

      <div className="flex justify-end">
        <DeleteEsimButton esimId={esim.id} />
      </div>
    </div>
  );
}
