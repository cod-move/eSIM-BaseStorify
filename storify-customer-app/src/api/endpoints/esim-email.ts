import { EsimEmailCodeResult, EsimEmailConfirmResult } from '@/contracts/mobile/shop/v1/esim';

import { api } from '../api';

/** Mails a code to the address the shopper wants to sign in with instead. */
export function sendEsimEmailCode(locale: string, email: string) {
  return api.data(
    { locale, path: '/me/esim-email/code', method: 'POST', auth: 'user', body: { email } },
    EsimEmailCodeResult
  );
}

/** The code moves the account to the new address; other devices are signed out. */
export function confirmEsimEmail(locale: string, code: string) {
  return api.data(
    { locale, path: '/me/esim-email', method: 'POST', auth: 'user', body: { code } },
    EsimEmailConfirmResult
  );
}
