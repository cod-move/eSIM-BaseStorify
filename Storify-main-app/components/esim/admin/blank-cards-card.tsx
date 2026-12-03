"use client";

import { useCallback, useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { Loader2, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/components/ui/toast-notification";
import { useConfirmation } from "@/components/ui/confirmation-dialog";
import { useFallbackTranslator } from "@/hooks/use-fallback-translator";
import { apiClient } from "@/lib/api/client";
import { parseBlankCards } from "@/lib/esim/numbers/import";
import type { AdminBlankCard } from "@/lib/esim/numbers/blank-cards";

export type BlankCardList = { cards: AdminBlankCard[]; available: number; used: number };

/** Reads the stock: available cards (or all), matching ICCID digits. */
export function useBlankCards(search: string, status: "available" | "all") {
  const [list, setList] = useState<BlankCardList | null>(null);
  const [loading, setLoading] = useState(false);
  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ status, limit: "50" });
      if (search.trim()) params.set("search", search.trim());
      setList(await apiClient.get<BlankCardList>(`/api/esim/admin/blank-cards?${params}`));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setLoading(false);
    }
  }, [search, status]);
  useEffect(() => {
    const timer = setTimeout(() => void load(), 250);
    return () => clearTimeout(timer);
  }, [load]);
  return { list, loading, reload: load };
}

/**
 * Admin → eSIM → Numbers: blank eSIM cards entered ahead of time for new QR
 * code requests, one a line (ICCID LPA PIN1 PUK1 PIN2 PUK2). A request is then
 * answered by picking one by ICCID; it is marked used with the number.
 */
export function EsimBlankCardsCard({ canManage }: { canManage: boolean }) {
  const t = useFallbackTranslator(useTranslations());
  const { confirm } = useConfirmation();
  const [text, setText] = useState("");
  const [batch, setBatch] = useState("");
  const [busy, setBusy] = useState(false);
  const [search, setSearch] = useState("");
  const [showUsed, setShowUsed] = useState(false);
  const { list, loading, reload } = useBlankCards(search, showUsed ? "all" : "available");
  const preview = text.trim() ? parseBlankCards(text) : null;

  async function enter() {
    if (!preview?.cards.length) return;
    setBusy(true);
    try {
      const report = await apiClient.post<{ imported: number; existing: number; problems: unknown[] }>("/api/esim/admin/blank-cards", {
        action: "import",
        text,
        batch: batch || undefined,
      });
      toast.success(
        t("admin.esim.blankImported", "{imported} cards entered, {existing} already here", { imported: report.imported, existing: report.existing }),
      );
      setText("");
      await reload();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }

  async function remove(card: AdminBlankCard) {
    const ok = await confirm({
      type: "warning",
      title: t("admin.esim.blankRemoveTitle", "Remove ICCID {iccid} from stock?", { iccid: card.iccid }),
      description: t("admin.esim.blankRemoveText", "Only the stock entry goes; nothing changes at TopConnect."),
      confirmText: t("admin.esim.blankRemove", "Remove"),
    });
    if (!ok) return;
    try {
      await apiClient.post("/api/esim/admin/blank-cards", { action: "delete", ids: [card.id] });
      await reload();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    }
  }

  const problemText = {
    fields: t("admin.esim.qrCardFields", "Paste one line: ICCID LPA PIN1 PUK1 PIN2 PUK2, split by spaces"),
    iccid: t("admin.esim.qrCardIccid", "The first field must be the new ICCID (18–22 digits)"),
    lpa: t("admin.esim.qrCardLpa", "The second field must be the full activation code: LPA:1$address$code"),
    pin: t("admin.esim.qrCardPin", "PIN and PUK codes must be 4–10 digits"),
    duplicate: t("admin.esim.blankDuplicate", "This ICCID is listed twice"),
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">
          {t("admin.esim.blankTitle", "Blank cards for new QR codes")}
          {list ? (
            <span className="ms-2 text-sm font-normal text-muted-foreground">
              {t("admin.esim.blankCounts", "{available} in stock · {used} used", { available: list.available, used: list.used })}
            </span>
          ) : null}
        </CardTitle>
        <p className="text-sm text-muted-foreground">
          {t(
            "admin.esim.blankHint",
            "Enter blank eSIM cards ahead of time, one a line: ICCID LPA PIN1 PUK1 PIN2 PUK2, split by spaces. A new QR code request can then be answered by picking a card by its ICCID; the card is marked used with the number it went to.",
          )}
        </p>
      </CardHeader>
      <CardContent className="space-y-4">
        {canManage ? (
          <div className="space-y-2">
            <Textarea
              rows={4}
              className="font-mono text-xs"
              placeholder="8937204017170000000 LPA:1$smdp.example.com$ACTIVATIONCODE 1234 12345678 5678 87654321"
              value={text}
              onChange={(event) => setText(event.target.value)}
            />
            {preview ? (
              <div className="space-y-1 text-xs">
                <p className="text-muted-foreground">
                  {t("admin.esim.blankPreview", "{count} cards read", { count: preview.cards.length })}
                </p>
                {preview.problems.slice(0, 10).map((problem) => (
                  <p key={problem.line} className="text-destructive">
                    {t("admin.esim.blankLine", "Line {line}", { line: problem.line })}: {problemText[problem.reason]} · <span className="font-mono">{problem.text}</span>
                  </p>
                ))}
              </div>
            ) : null}
            <div className="flex flex-wrap gap-2">
              <Input
                className="max-w-xs"
                placeholder={t("admin.esim.blankBatch", "Batch name (optional)")}
                value={batch}
                maxLength={80}
                onChange={(event) => setBatch(event.target.value)}
              />
              <Button disabled={busy || !preview?.cards.length} onClick={() => void enter()}>
                {busy ? <Loader2 className="me-2 h-4 w-4 animate-spin" /> : null}
                {t("admin.esim.blankEnter", "Enter {count} cards", { count: preview?.cards.length ?? 0 })}
              </Button>
            </div>
          </div>
        ) : null}

        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <Input
              className="max-w-xs"
              inputMode="numeric"
              placeholder={t("admin.esim.blankSearch", "Search ICCID digits")}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
            <Button size="sm" variant={showUsed ? "default" : "outline"} onClick={() => setShowUsed((value) => !value)}>
              {t("admin.esim.blankShowUsed", "Include used")}
            </Button>
            {loading ? <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" /> : null}
          </div>
          {list && list.cards.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t("admin.esim.blankNone", "No blank cards here.")}</p>
          ) : (
            <ul className="divide-y text-sm">
              {list?.cards.map((card) => (
                <li key={card.id} className="flex flex-wrap items-center gap-2 py-2">
                  <span className="font-mono">{card.iccid}</span>
                  <span className="font-mono text-xs text-muted-foreground">{card.lpaEnd}</span>
                  <span className="text-xs text-muted-foreground">PIN/PUK {card.pins}/4</span>
                  {card.batch ? <Badge variant="outline">{card.batch}</Badge> : null}
                  {card.status === "used" ? (
                    <Badge variant="secondary">
                      {t("admin.esim.blankUsedBy", "Used by +{number}", { number: card.usedBy?.msisdn ?? "" })}
                    </Badge>
                  ) : canManage ? (
                    <Button size="icon" variant="ghost" className="ms-auto h-8 w-8" aria-label={t("admin.esim.blankRemove", "Remove")} onClick={() => void remove(card)}>
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
