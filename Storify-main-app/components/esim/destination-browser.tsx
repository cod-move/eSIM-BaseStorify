"use client";

import { useMemo, useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Search } from "lucide-react";
import Link from "@/components/language/link";
import { Input } from "@/components/ui/input";
import { useFallbackTranslator } from "@/hooks/use-fallback-translator";
import { cn } from "@/lib/utils";
import { CONTINENTS, CONTINENT_LABELS, type Continent } from "@/lib/esim/storefront/continents";
import { DestinationCard, type BrowserDestination } from "@/components/esim/destination-card";

export type { BrowserDestination } from "@/components/esim/destination-card";

/**
 * Destinations in tabs — countries, regions, global (WEB-30, WEB-12).
 *
 * The overview page uses all of it: a search over every destination (a
 * country also finds the regional and global plans that cover it) and the
 * countries grouped by continent, with a row of continent chips that shows
 * one continent's countries (or all of them). The tabs block draws it without search,
 * ungrouped, a few per tab, with a link to the overview.
 */

type Tab = "local" | "regional" | "global";

interface DestinationBrowserProps {
  destinations: BrowserDestination[];
  search?: boolean;
  /** Countries under continent headings (the overview). */
  grouped?: boolean;
  /** Most cards per tab; absent shows all. */
  limit?: number;
  /** Tab titles set in the page builder, in place of the defaults. */
  labels?: Partial<Record<Tab, string>>;
  /** A "View all" link under the cards. */
  viewAllHref?: string;
  showPrice?: boolean;
}

export function DestinationBrowser({
  destinations,
  search = true,
  grouped = true,
  limit,
  labels,
  viewAllHref,
  showPrice = true,
}: DestinationBrowserProps) {
  const t = useFallbackTranslator(useTranslations());
  const [query, setQuery] = useState("");
  const [tab, setTab] = useState<Tab>("local");
  const [continent, setContinent] = useState<Continent | "all">("all");
  const needle = query.trim().toLowerCase();

  const matches = useMemo(() => {
    if (!needle) return [];
    return destinations
      .filter((destination) =>
        destination.name.toLowerCase().includes(needle) ||
        Boolean(destination.englishName?.toLowerCase().includes(needle)) ||
        destination.countryNames.some((country) => country.toLowerCase().includes(needle)),
      )
      .sort((a, b) => {
        // The country itself first, then bundles that cover it.
        const rank = (destination: BrowserDestination) =>
          destination.name.toLowerCase().startsWith(needle) ? 0 : destination.scope === "local" ? 1 : destination.scope === "regional" ? 2 : 3;
        return rank(a) - rank(b) || a.name.localeCompare(b.name);
      });
  }, [destinations, needle]);

  const byTab = (scope: Tab) => destinations.filter((destination) => destination.scope === scope);
  const allTabs: Array<{ id: Tab; label: string; count: number }> = [
    { id: "local", label: labels?.local || t("esim.browse.local", "Countries"), count: byTab("local").length },
    { id: "regional", label: labels?.regional || t("esim.browse.regional", "Regions"), count: byTab("regional").length },
    { id: "global", label: labels?.global || t("esim.browse.global", "Global"), count: byTab("global").length },
  ];
  const tabs = allTabs.filter((entry) => entry.count > 0);
  const active = tabs.some((entry) => entry.id === tab) ? tab : tabs[0]?.id;

  const grid = (items: BrowserDestination[]) => (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
      {items.map((destination) => (
        <DestinationCard key={destination.path} destination={destination} showPrice={showPrice} />
      ))}
    </div>
  );

  return (
    <div className="space-y-6">
      {search ? (
        <div className="relative max-w-xl">
          <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t("esim.browse.search", "Where are you going?")}
            aria-label={t("esim.browse.search", "Where are you going?")}
            className="h-11 ps-9"
          />
        </div>
      ) : null}

      {needle ? (
        matches.length ? (
          grid(matches)
        ) : (
          <p className="text-sm text-muted-foreground">{t("esim.browse.noMatch", "No destination matches \"{query}\".", { query })}</p>
        )
      ) : active ? (
        <>
          {/* A pill switch, centred in the home page block. */}
          <div className={cn("flex", !search && "justify-center")}>
            <div role="tablist" className="flex max-w-full gap-1 overflow-x-auto rounded-full border bg-card p-1 shadow-sm">
              {tabs.map((entry) => (
                <button
                  key={entry.id}
                  role="tab"
                  type="button"
                  aria-selected={active === entry.id}
                  onClick={() => setTab(entry.id)}
                  className={cn(
                    "shrink-0 rounded-full px-5 py-2 text-sm font-medium transition-colors sm:min-w-32 sm:px-8 sm:text-base",
                    active === entry.id
                      ? "bg-gradient-to-r from-primary/85 to-primary text-primary-foreground shadow"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {entry.label}
                  {search ? <span className="ms-1 text-xs opacity-70">({entry.count})</span> : null}
                </button>
              ))}
              {/* Not a tab: the number eSIMs have a page of their own. */}
              <Link
                href="/esim/numbers"
                className="shrink-0 rounded-full px-5 py-2 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground sm:min-w-32 sm:px-8 sm:text-base"
              >
                {t("esim.browse.numbers", "Number eSIM")}
              </Link>
            </div>
          </div>
          {active === "local" && grouped ? (
            <ContinentGroups
              countries={byTab("local")}
              selected={continent}
              onSelect={setContinent}
              allLabel={t("esim.browse.allContinents", "All")}
              labelOf={(entry) => t(`esim.continent.${entry}`, CONTINENT_LABELS[entry])}
              grid={grid}
            />
          ) : (
            grid(limit ? byTab(active).slice(0, limit) : byTab(active))
          )}
          {viewAllHref ? (
            <div className="flex justify-center pt-2">
              <Link
                href={viewAllHref}
                className="inline-flex h-12 w-full max-w-sm items-center justify-center rounded-full bg-gradient-to-r from-primary/85 to-primary px-8 text-base font-medium text-primary-foreground shadow transition-opacity hover:opacity-90"
              >
                {t("esim.browse.viewAll", "View all destinations")}
              </Link>
            </div>
          ) : null}
        </>
      ) : (
        <p className="text-sm text-muted-foreground">{t("esim.browse.empty", "No destinations are on sale yet.")}</p>
      )}
    </div>
  );
}

/**
 * The countries under continent headings, with a row of continent chips
 * (scrolling sideways on a phone): "All" shows every continent, a chip only
 * its countries.
 */
function ContinentGroups({
  countries,
  selected,
  onSelect,
  allLabel,
  labelOf,
  grid,
}: {
  countries: BrowserDestination[];
  selected: Continent | "all";
  onSelect: (continent: Continent | "all") => void;
  allLabel: string;
  labelOf: (continent: Continent) => string;
  grid: (items: BrowserDestination[]) => ReactNode;
}) {
  const groups = CONTINENTS.map((entry) => ({
    continent: entry,
    items: countries.filter((destination) => (destination.continent ?? "other") === entry),
  })).filter((group) => group.items.length > 0);
  // A continent that has no countries left falls back to all of them.
  const current = groups.some((group) => group.continent === selected) ? selected : "all";
  const shown = current === "all" ? groups : groups.filter((group) => group.continent === current);
  const chip = (id: Continent | "all", label: string, count: number) => (
    <button
      key={id}
      type="button"
      aria-pressed={current === id}
      onClick={() => onSelect(id)}
      className={cn(
        "shrink-0 rounded-full border px-4 py-1.5 text-sm font-medium transition-colors",
        current === id ? "border-primary bg-primary text-primary-foreground" : "bg-card text-muted-foreground hover:border-primary/50 hover:text-foreground",
      )}
    >
      {label}
      <span className="ms-1 text-xs opacity-70">{count}</span>
    </button>
  );

  return (
    <div className="space-y-6">
      {groups.length > 1 ? (
        <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:flex-wrap sm:px-0">
          {chip("all", allLabel, countries.length)}
          {groups.map((group) => chip(group.continent, labelOf(group.continent), group.items.length))}
        </div>
      ) : null}
      <div className="space-y-8">
        {shown.map((group) => (
          <section key={group.continent} className="space-y-3">
            <h2 className="text-lg font-semibold">{labelOf(group.continent)}</h2>
            {grid(group.items)}
          </section>
        ))}
      </div>
    </div>
  );
}
