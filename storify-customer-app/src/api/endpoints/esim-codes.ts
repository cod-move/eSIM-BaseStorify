/** Endpoints: the shopper's card codes (the eSIM module's code products). */
import { EsimCodeList, EsimCodeRevealed } from '@/contracts/mobile/shop/v1/esim';

import { api } from '../api';

/** The shopper's codes, newest first, without the codes themselves. */
export function getEsimCodes(locale: string, signal: AbortSignal) {
  return api.data({ locale, path: '/me/esim-codes', auth: 'user', signal }, EsimCodeList);
}

/** One code in full; each showing is counted on the code. */
export function revealEsimCode(locale: string, id: string) {
  return api.data(
    { locale, path: `/me/esim-codes/${encodeURIComponent(id)}/reveal`, method: 'POST', auth: 'user', body: {} },
    EsimCodeRevealed
  );
}
