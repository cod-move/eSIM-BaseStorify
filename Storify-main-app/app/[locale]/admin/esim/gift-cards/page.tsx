import { setRequestLocale } from "next-intl/server";
import { esimPageAccess } from "@/lib/esim/admin/page-access";
import { getGiftCardSettings, listGiftCardsAdmin, type GiftCardFilters } from "@/lib/esim/admin/gift-cards";
import { EsimGiftCardsAdmin } from "@/components/esim/admin/gift-cards-admin";

interface PageProps {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ status?: string; kind?: string; origin?: string; search?: string; page?: string }>;
}

const STATUSES = ["all", "active", "redeemed", "cancelled", "expired"] as const;

/** Admin → eSIM → Gift cards: every card, making free ones, and the settings for shoppers buying them. */
export default async function AdminEsimGiftCardsPage({ params, searchParams }: PageProps) {
  const { locale } = await params;
  setRequestLocale(locale);
  const { canManage } = await esimPageAccess(locale);
  const query = await searchParams;
  const filters: GiftCardFilters = {
    status: (STATUSES as readonly string[]).includes(query.status ?? "") ? (query.status as GiftCardFilters["status"]) : "all",
    kind: query.kind,
    origin: query.origin,
    search: query.search,
    page: Number(query.page) || 1,
  };
  const [list, settings] = await Promise.all([listGiftCardsAdmin(filters), getGiftCardSettings()]);
  return <EsimGiftCardsAdmin list={list} settings={settings} filters={filters} canManage={canManage} />;
}
