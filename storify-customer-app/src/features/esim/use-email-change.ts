import { useMutation, useQueryClient } from '@tanstack/react-query';

import { confirmEsimEmail, sendEsimEmailCode } from '@/api/endpoints/esim-email';
import { queryKeys } from '@/api/query-keys';
import { useLocale } from '@/i18n/locale-store';

/** Step 1 of the sign-in email change: a code to the new address. */
export function useSendEmailCode() {
  const locale = useLocale();
  return useMutation({ mutationFn: (email: string) => sendEsimEmailCode(locale, email) });
}

/** Step 2: the code moves the account; the profile is read again. */
export function useConfirmEmail() {
  const locale = useLocale();
  const client = useQueryClient();
  return useMutation({
    mutationFn: (code: string) => confirmEsimEmail(locale, code),
    onSuccess: () => void client.invalidateQueries({ queryKey: queryKeys.me(locale) }),
  });
}
