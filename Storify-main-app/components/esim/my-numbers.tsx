"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { ChevronRight, LayoutGrid, List, Phone } from "lucide-react";
import Link from "@/components/language/link";
import { Card, CardContent } from "@/components/ui/card";
import { InstallQrButton } from "@/components/esim/install-qr-button";
import { useFallbackTranslator } from "@/hooks/use-fallback-translator";
import { cn } from "@/lib/utils";
import { NUMBERS_VIEW_COOKIE, type NumbersView } from "@/lib/esim/account/numbers-view";

export interface NumberRowView {
  id: string;
  /** "+44 7700 900123" */
  title: string;
  remark: string | null;
  /** "Credit €5.00 · Kept until 1 Jan 2027", already translated. */
  meta: string;
}

/** Kept a year, so the server draws the same view next time. */
function rememberView(view: NumbersView) {
  document.cookie = `${NUMBERS_VIEW_COOKIE}=${view}; path=/; max-age=31536000; samesite=lax`;
}

/**
 * "My numbers" on the My eSIMs page: cards or a compact list, as the shopper
 * chose (kept in a cookie, so the server draws the same view next time), each
 * with the install QR button. The page draws the paging around it.
 */
export function MyNumbers({ rows, initialView }: { rows: NumberRowView[]; initialView: NumbersView }) {
  const t = useFallbackTranslator(useTranslations());
  const [view, setView] = useState<NumbersView>(initialView);

  const choose = (next: NumbersView) => {
    setView(next);
    rememberView(next);
  };

  const toggle = (
    <div className="inline-flex rounded-md border p-0.5" role="group" aria-label={t("esim.account.view", "View")}>
      {(
        [
          ["cards", LayoutGrid, t("esim.account.viewCards", "Cards")],
          ["list", List, t("esim.account.viewList", "List")],
        ] as const
      ).map(([value, Icon, label]) => (
        <button
          key={value}
          type="button"
          aria-pressed={view === value}
          title={label}
          onClick={() => choose(value)}
          className={cn(
            "inline-flex items-center gap-1 rounded px-2 py-1 text-xs",
            view === value ? "bg-muted font-medium text-foreground" : "text-muted-foreground hover:text-foreground",
          )}
        >
          <Icon className="h-4 w-4" />
          <span className="hidden sm:inline">{label}</span>
        </button>
      ))}
    </div>
  );

  const name = (row: NumberRowView) => (row.remark ? `${row.title} · ${row.remark}` : row.title);

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-base font-semibold">{t("esim.number.myNumbers", "My numbers")}</h2>
        {toggle}
      </div>
      {view === "cards" ? (
        <div className="grid gap-3 sm:grid-cols-2">
          {rows.map((row) => (
            <Card key={row.id} className="relative gap-0 py-0 transition-colors hover:bg-muted/40">
              <CardContent className="flex items-start gap-3 p-4">
                <Phone className="mt-0.5 h-6 w-6 shrink-0 text-primary" />
                <div className="min-w-0 flex-1 space-y-1">
                  <Link href={`/account/esims/numbers/${row.id}`} className="block font-mono font-medium after:absolute after:inset-0">
                    {row.title}
                  </Link>
                  {row.remark ? <div className="truncate text-sm">{row.remark}</div> : null}
                  {row.meta ? <div className="text-xs text-muted-foreground">{row.meta}</div> : null}
                </div>
                <InstallQrButton kind="number" id={row.id} title={name(row)} detailHref={`/account/esims/numbers/${row.id}`} />
              </CardContent>
            </Card>
          ))}
        </div>
      ) : (
        <Card className="gap-0 py-0">
          <CardContent className="divide-y p-0">
            {rows.map((row) => (
              <div key={row.id} className="relative flex items-center gap-3 px-4 py-2.5 transition-colors hover:bg-muted/40">
                <div className="min-w-0 flex-1 sm:flex sm:items-center sm:gap-4">
                  <Link href={`/account/esims/numbers/${row.id}`} className="block shrink-0 font-mono text-sm font-medium after:absolute after:inset-0">
                    {row.title}
                  </Link>
                  <div className="min-w-0 truncate text-xs text-muted-foreground sm:flex-1">{[row.remark, row.meta].filter(Boolean).join(" · ")}</div>
                </div>
                <InstallQrButton kind="number" id={row.id} title={name(row)} detailHref={`/account/esims/numbers/${row.id}`} />
                <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground rtl:rotate-180" />
              </div>
            ))}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
