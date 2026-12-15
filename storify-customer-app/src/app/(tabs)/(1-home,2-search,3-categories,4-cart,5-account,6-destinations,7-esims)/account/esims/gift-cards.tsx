import { Stack } from 'expo-router';
import { useTranslations } from 'use-intl';

import { ErrorState, LoadingState } from '@/components/ui/state-view';
import { GiftCardsView } from '@/features/esim/gift-cards-view';
import { useEsimGiftCards } from '@/features/esim/use-gift-cards';

/** Gift cards (the eSIM module): the website's /account/esims/gift-cards. */
export default function EsimGiftCardsScreen() {
  const t = useTranslations('esim.giftCards');
  const cards = useEsimGiftCards();

  const body = () => {
    if (cards.isPending) return <LoadingState />;
    if (cards.isError)
      return <ErrorState error={cards.error} onRetry={() => void cards.refetch()} />;
    return <GiftCardsView data={cards.data} />;
  };

  return (
    <>
      <Stack.Screen options={{ title: t('title') }} />
      {body()}
    </>
  );
}
