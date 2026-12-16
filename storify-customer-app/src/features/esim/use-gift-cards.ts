import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import {
  cancelEsimGiftCard,
  checkEsimGiftCard,
  getEsimGiftCards,
  redeemEsimGiftCard,
  revealEsimGiftCard,
  searchEsimGiftPlans,
} from '@/api/endpoints/esim-gift-cards';
import { STALE } from '@/api/query-client';
import { queryKeys } from '@/api/query-keys';
import { useLocale } from '@/i18n/locale-store';

/** The shopper's gift cards and what they may buy, read again each time the screen opens. */
export function useEsimGiftCards() {
  const locale = useLocale();
  return useQuery({
    queryKey: queryKeys.esimGiftCards(locale),
    queryFn: ({ signal }) => getEsimGiftCards(locale, signal),
    staleTime: STALE.private,
    refetchOnMount: 'always',
  });
}

/** What a code gives. */
export function useCheckEsimGiftCard() {
  const locale = useLocale();
  return useMutation({ mutationFn: (code: string) => checkEsimGiftCard(locale, code) });
}

/** Redeems a code; the cards, the balance and My eSIMs are read again. */
export function useRedeemEsimGiftCard() {
  const locale = useLocale();
  const client = useQueryClient();
  return useMutation({
    mutationFn: (code: string) => redeemEsimGiftCard(locale, code),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: queryKeys.esimGiftCards(locale) });
      void client.invalidateQueries({ queryKey: queryKeys.esimWallet(locale) });
      void client.invalidateQueries({ queryKey: queryKeys.esimList(locale) });
      void client.invalidateQueries({ queryKey: queryKeys.esimNumberList(locale) });
    },
  });
}

/** A bought card's full code (never cached: each showing is counted). */
export function useRevealEsimGiftCard() {
  const locale = useLocale();
  return useMutation({ mutationFn: (id: string) => revealEsimGiftCard(locale, id) });
}

/** Cancels a bought card; the cards and the balance are read again. */
export function useCancelEsimGiftCard() {
  const locale = useLocale();
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => cancelEsimGiftCard(locale, id),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: queryKeys.esimGiftCards(locale) });
      void client.invalidateQueries({ queryKey: queryKeys.esimWallet(locale) });
    },
  });
}

/** Two letters, or one character of a script without spaces ("日"). */
export const giftPlanSearchable = (query: string) =>
  query.trim().length >= 2 || /[^\u0000-\u024f]/.test(query.trim());

/** Plans a card can hold, once the shopper typed enough (`giftPlanSearchable`). */
export function useEsimGiftPlans(q: string) {
  const locale = useLocale();
  const query = q.trim();
  return useQuery({
    queryKey: queryKeys.esimGiftPlans(locale, query),
    queryFn: ({ signal }) => searchEsimGiftPlans(locale, query, signal),
    staleTime: STALE.private,
    enabled: giftPlanSearchable(query),
  });
}
