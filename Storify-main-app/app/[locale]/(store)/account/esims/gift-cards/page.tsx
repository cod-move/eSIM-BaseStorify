import { notFound } from "next/navigation";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { connectDB } from "@/lib/db";
import { getAccountSession } from "@/lib/customers/account-data";
import { giftCardsPage } from "@/lib/esim/gift-cards/shopper";
import { GiftCardsView } from "@/components/esim/gift-cards-view";

interface PageProps {
  params: Promise<{ locale: string }>;
}

/** Gift cards (account menu): redeem a code, buy a card for someone, and the cards bought. */
export default async function AccountGiftCardsPage({ params }: PageProps) {
  const { locale } = await params;
  setRequestLocale(locale);
  const session = await getAccountSession();
  if (!session) notFound();
  await connectDB();
  const [t, data] = await Promise.all([getTranslations(), giftCardsPage(session.user.id)]);
  const tr = (key: string, fallback: string) => (t.has(key) ? t(key) : fallback);

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h1 className="text-xl font-bold sm:text-2xl">{tr("esim.giftCards.title", "Gift cards")}</h1>
        <p className="text-sm text-muted-foreground">
          {tr("esim.giftCards.description", "A gift card gives balance, an eSIM plan or a phone number to whoever redeems it.")}
        </p>
      </div>
      <GiftCardsView data={JSON.parse(JSON.stringify(data))} />
    </div>
  );
}
