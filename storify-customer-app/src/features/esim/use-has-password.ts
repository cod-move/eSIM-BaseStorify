import { useQuery, useQueryClient } from '@tanstack/react-query';

import { api } from '@/api/api';
import { queryKeys } from '@/api/query-keys';
import { EsimPasswordStatus } from '@/contracts/mobile/shop/v1/esim';
import { useLocale } from '@/i18n/locale-store';

/**
 * Whether the account has a password (GET /me/esim-password). One that only
 * signs in with Google, Apple or an emailed code has none, so the password
 * sheet asks for no old one. When the store cannot say, the sheet asks as usual.
 */
export function useHasPassword() {
  const locale = useLocale();
  const client = useQueryClient();
  const queryKey = [...queryKeys.me(locale), 'has-password'];
  const query = useQuery({
    queryKey,
    queryFn: ({ signal }) =>
      api.data({ locale, path: '/me/esim-password', auth: 'user', signal }, EsimPasswordStatus),
    staleTime: 0,
  });
  return {
    checking: query.isPending,
    hasPassword: query.data?.hasPassword ?? true,
    /** The account has one now: it was just set, or the store asked for it. */
    markSet: () => client.setQueryData<EsimPasswordStatus>(queryKey, { hasPassword: true }),
  };
}
