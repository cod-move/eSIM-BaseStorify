import { getTranslations, setRequestLocale } from "next-intl/server";
import { cookies } from "next/headers";
import { ChevronLeft, ChevronRight, Gift, Plus, Smartphone, Wallet } from "lucide-react";
import Link from "@/components/language/link";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { connectDB } from "@/lib/db";
import { getAccountSession } from "@/lib/customers/account-data";
import { pageCustomerEsims } from "@/lib/esim/account/esims";
import { formatBytes, remainingPercent } from "@/lib/esim/account/display";
import { EsimStatusBadge, UsageBar } from "@/components/esim/esim-status-badge";
import { storeCreditSummary } from "@/lib/store-credit/store-credit";
import { formatStorePrice } from "@/lib/esim/topup/format";
import { pageCustomerNumbers } from "@/lib/esim/numbers/account";
import { listBalanceLevel } from "@/lib/esim/numbers/balance-policy";
import { formatAmount } from "@/lib/esim/numbers/line";
import { getTelegramSettings } from "@/models/esim-telegram.model";
import { MyNumbers } from "@/components/esim/my-numbers";
import { InstallQrButton } from "@/components/esim/install-qr-button";
import { NUMBERS_VIEW_COOKIE, numbersViewOf } from "@/lib/esim/account/numbers-view";

interface PageProps {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

/**
 * "My eSIMs" (USR-01): the shopper's numbers (NUM-06), then every eSIM they
 * bought, newest first, each list paged on its own (`npage`, `page`). Numbers
 * show as cards or a list, as the shopper chose; every row has a QR button
 * that opens its install QR code. The layout has already required a session.
 */
export default async function AccountEsimsPage({ params, searchParams }: PageProps) {
  const { locale } = await params;
  const query = await searchParams;
  const pageParam = (name: string) => Number(Array.isArray(query[name]) ? query[name][0] : query[name]) || 1;
  const wantedPage = pageParam("page");
  const wantedNumberPage = pageParam("npage");
  const numbersView = numbersViewOf((await cookies()).get(NUMBERS_VIEW_COOKIE)?.value);
  setRequestLocale(locale);
  const t = await getTranslations();
  const tr = (key: string, fallback: string, values?: Record<string, string | number>) =>
    t.has(key) ? t(key, values) : fallback.replace(/\{(\w+)\}/g, (_, name) => String(values?.[name] ?? ""));
  const session = await getAccountSession();
  await connectDB();
  const emptyPage = { items: [], page: 1, totalPages: 1, total: 0 };
  const [esimPage, balances, numberPage] = session
    ? await Promise.all([
        pageCustomerEsims(session.user.id, wantedPage),
        storeCreditSummary(session.user.id),
        pageCustomerNumbers(session.user.id, wantedNumberPage),
      ])
    : [emptyPage, [], emptyPage];
  const esims = esimPage.items;
  const numbers = numberPage.items;
  // The rewards centre card names check-ins only once they are open.
  const rewardsOpen = (await getTelegramSettings()).enabled;
  // Each list keeps the other's page; a numbers page jumps back to the numbers.
  const href = (esimsAt: number, numbersAt: number, anchor = "") => {
    const search = new URLSearchParams();
    if (numbersAt > 1) search.set("npage", String(numbersAt));
    if (esimsAt > 1) search.set("page", String(esimsAt));
    const text = search.toString();
    return `/account/esims${text ? `?${text}` : ""}${anchor}`;
  };
  const pageHref = (page: number) => href(page, numberPage.page, "#my-esims");
  const numberPageHref = (page: number) => href(esimPage.page, page, "#my-numbers");
  const balance = balances.find((entry) => entry.currency === "USD")?.balance ?? 0;
  const date = new Intl.DateTimeFormat(locale, { dateStyle: "medium" });
  const pagerLabels = {
    pages: tr("esim.account.pages", "Pages"),
    previous: tr("esim.account.previous", "Previous"),
    next: tr("esim.account.next", "Next"),
    pageOf: (page: number, pages: number) => tr("esim.account.pageOf", "Page {page} of {pages}", { page, pages }),
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="hidden lg:block">
          <h1 className="text-xl font-bold sm:text-2xl">{tr("esim.account.title", "My eSIMs")}</h1>
          <p className="text-sm text-muted-foreground sm:text-base">
            {tr("esim.account.description", "Install, check remaining data and top up your eSIMs.")}
          </p>
        </div>
        {esims.length ? (
          <Button asChild className="w-full sm:ms-auto sm:w-auto">
            <Link href="/esim">
              <Plus className="me-1 h-4 w-4" />
              {tr("esim.account.buyNew", "Buy a new eSIM")}
            </Link>
          </Button>
        ) : null}
      </div>

      <Link href="/account/esims/balance" className="block">
        <Card className="gap-0 py-0 transition-colors hover:bg-muted/40">
          <CardContent className="flex items-center justify-between gap-4 p-4 text-sm">
            <span className="flex items-center gap-3">
              <Wallet className="h-5 w-5 shrink-0 text-primary" aria-hidden />
              <span>
                {tr("esim.wallet.title", "Balance")}: <b>{formatStorePrice(Math.round(balance * 100), locale)}</b>
              </span>
            </span>
            <span className="inline-flex items-center gap-1 font-medium text-primary">
              {tr("esim.wallet.add", "Add money")}
              <ChevronRight className="h-4 w-4 rtl:rotate-180" />
            </span>
          </CardContent>
        </Card>
      </Link>
      <Link href="/account/esims/rewards" className="block">
        <Card className="gap-0 py-0 transition-colors hover:bg-muted/40">
          <CardContent className="flex items-center justify-between gap-4 p-4 text-sm">
            <span className="flex items-center gap-3">
              <Gift className="h-5 w-5 shrink-0 text-primary" aria-hidden />
              <span>
                <span className="font-medium">{tr("esim.rewards.centre", "Rewards centre")}</span>
                <span className="block text-xs text-muted-foreground">
                  {rewardsOpen
                    ? tr("esim.rewards.centreHint", "Check-in data · invite friends for data")
                    : tr("esim.rewards.centreHintInvite", "Invite friends and get rewarded")}
                </span>
              </span>
            </span>
            <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground rtl:rotate-180" />
          </CardContent>
        </Card>
      </Link>
      <Link href="/account/esims/verification" className="block text-sm text-muted-foreground hover:text-foreground">
        {tr("esim.kyc.link", "Identity verification")} →
      </Link>

      {numbers.length ? (
        <div id="my-numbers" className="scroll-mt-20 space-y-3">
          <MyNumbers
            initialView={numbersView}
            rows={numbers.map((number) => ({
              id: number.id,
              title: `+${number.dialCode} ${number.nationalNumber}`,
              remark: number.remark,
              level: listBalanceLevel(number.card?.balanceMinor, number.card?.blocked),
              credit:
                number.card?.balanceMinor !== null && number.card?.balanceMinor !== undefined
                  ? tr("esim.number.creditLeft", "Credit {amount}", {
                      amount: formatAmount(number.card.balanceMinor, number.card.currency ?? "EUR"),
                    })
                  : null,
              keptUntil: number.validUntil
                ? tr("esim.number.keptUntil", "Kept until {date}", {
                    date: date.format(number.validUntil),
                  })
                : null,
            }))}
          />
          <Pager current={numberPage.page} total={numberPage.totalPages} href={numberPageHref} labels={pagerLabels} />
          {esims.length ? <h2 className="pt-2 text-base font-semibold">{tr("esim.account.title", "My eSIMs")}</h2> : null}
        </div>
      ) : null}

      {esims.length === 0 && numbers.length ? null : esims.length === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-center gap-3 py-12 text-center">
            <Smartphone className="h-10 w-10 text-muted-foreground" />
            <p className="text-muted-foreground">{tr("esim.account.empty", "You have no eSIMs yet.")}</p>
            <Link href="/esim" className="text-sm font-medium text-primary hover:underline">
              {tr("esim.account.browse", "Find an eSIM for your trip")}
            </Link>
          </CardContent>
        </Card>
      ) : (
        <div id="my-esims" className="scroll-mt-20 space-y-3">
          {esims.map((esim) => {
            const percent = remainingPercent(esim.usage?.totalBytes, esim.usage?.remainingBytes);
            return (
              <Card key={esim.id} className="relative gap-0 py-0 transition-colors hover:bg-muted/40">
                <CardContent className="flex items-center gap-4 p-4">
                  <div className="text-2xl" aria-hidden>{esim.emoji ?? "📶"}</div>
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <Link href={`/account/esims/${esim.id}`} className="font-medium after:absolute after:inset-0">
                        {esim.remark || esim.planName}
                      </Link>
                      <EsimStatusBadge display={esim.display} label={tr(`esim.status.${esim.display.status}`, esim.display.label)} />
                    </div>
                    <div className="text-xs text-muted-foreground">
                      {esim.remark ? `${esim.planName} · ` : ""}
                      {tr("esim.account.order", "Order {number}", {
                        number: esim.orderNumber,
                      })}
                      {esim.expiresAt ? ` · ${tr("esim.account.expires", "Expires {date}", { date: date.format(esim.expiresAt) })}` : ""}
                    </div>
                    {percent !== null ? (
                      <div className="flex max-w-xs items-center gap-2">
                        <UsageBar percent={percent} />
                        <span className="whitespace-nowrap text-xs text-muted-foreground">
                          {tr("esim.account.left", "{amount} left", {
                            amount: formatBytes(esim.usage?.remainingBytes),
                          })}
                        </span>
                      </div>
                    ) : null}
                  </div>
                  {esim.display.status !== "issuing" && esim.display.status !== "failed" ? (
                    <InstallQrButton kind="esim" id={esim.id} title={esim.remark || esim.planName} detailHref={`/account/esims/${esim.id}`} />
                  ) : null}
                  <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground rtl:rotate-180" />
                </CardContent>
              </Card>
            );
          })}
          <Pager current={esimPage.page} total={esimPage.totalPages} href={pageHref} labels={pagerLabels} />
        </div>
      )}
    </div>
  );
}

/** Previous / "Page 2 of 5" / Next under a list; nothing when there is one page. */
function Pager({
  current,
  total,
  href,
  labels,
}: {
  current: number;
  total: number;
  href: (page: number) => string;
  labels: {
    pages: string;
    previous: string;
    next: string;
    pageOf: (page: number, pages: number) => string;
  };
}) {
  return total > 1 ? (
    <nav className="flex items-center justify-between gap-3 pt-2 text-sm" aria-label={labels.pages}>
      {current > 1 ? (
        <Button asChild variant="outline" size="sm">
          <Link href={href(current - 1)}>
            <ChevronLeft className="me-1 h-4 w-4 rtl:rotate-180" />
            {labels.previous}
          </Link>
        </Button>
      ) : (
        <span />
      )}
      <span className="text-muted-foreground">{labels.pageOf(current, total)}</span>
      {current < total ? (
        <Button asChild variant="outline" size="sm">
          <Link href={href(current + 1)}>
            {labels.next}
            <ChevronRight className="ms-1 h-4 w-4 rtl:rotate-180" />
          </Link>
        </Button>
      ) : (
        <span />
      )}
    </nav>
  ) : null;
}
