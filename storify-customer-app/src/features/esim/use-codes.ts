import { useMutation, useQuery } from '@tanstack/react-query';

import { getEsimCodes, revealEsimCode } from '@/api/endpoints/esim-codes';
import { STALE } from '@/api/query-client';
import { queryKeys } from '@/api/query-keys';
import { useLocale } from '@/i18n/locale-store';

/** The shopper's card codes, listed in My eSIMs. */
export function useEsimCodes(enabled = true) {
  const locale = useLocale();

  return useQuery({
    queryKey: queryKeys.esimCodeList(locale),
    queryFn: ({ signal }) => getEsimCodes(locale, signal),
    select: (data) => data.items,
    staleTime: STALE.private,
    enabled,
  });
}

/** Shows one code in full (never cached: each showing is counted). */
export function useRevealEsimCode() {
  const locale = useLocale();

  return useMutation({ mutationFn: (id: string) => revealEsimCode(locale, id) });
}
