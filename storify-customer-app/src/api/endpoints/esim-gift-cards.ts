/** Endpoints: gift cards (the eSIM module; the website's /account/esims/gift-cards). */
import {
  EsimGiftCancelResult,
  EsimGiftCards,
  EsimGiftCheck,
  EsimGiftCode,
  EsimGiftPlans,
  EsimGiftRedeemResult,
} from '@/contracts/mobile/shop/v1/esim';

import { api } from '../api';

/** The cards the shopper bought and redeemed, and what they may buy. */
export function getEsimGiftCards(locale: string, signal: AbortSignal) {
  return api.data({ locale, path: '/me/esim-gift-cards', auth: 'user', signal }, EsimGiftCards);
}

/** What a code gives, without redeeming it. */
export function checkEsimGiftCard(locale: string, code: string) {
  return api.data(
    { locale, path: '/me/esim-gift-cards/check', method: 'POST', auth: 'user', body: { code } },
    EsimGiftCheck
  );
}

/** Redeems a code: balance at once, or a free order for a plan or a number. */
export function redeemEsimGiftCard(locale: string, code: string) {
  return api.data(
    { locale, path: '/me/esim-gift-cards/redeem', method: 'POST', auth: 'user', body: { code } },
    EsimGiftRedeemResult
  );
}

/** A bought card's full code. */
export function revealEsimGiftCard(locale: string, id: string) {
  return api.data(
    {
      locale,
      path: `/me/esim-gift-cards/${encodeURIComponent(id)}/reveal`,
      method: 'POST',
      auth: 'user',
      body: {},
    },
    EsimGiftCode
  );
}

/** Cancels a bought card nobody redeemed; what was paid goes back to the balance. */
export function cancelEsimGiftCard(locale: string, id: string) {
  return api.data(
    {
      locale,
      path: `/me/esim-gift-cards/${encodeURIComponent(id)}/cancel`,
      method: 'POST',
      auth: 'user',
      body: {},
    },
    EsimGiftCancelResult
  );
}

/** Plans a card can hold, by destination name. */
/** One destination's plans a card can hold; `slug` from GET /esim/destinations. */
export function getEsimGiftPlans(locale: string, slug: string, signal: AbortSignal) {
  return api.data(
    { locale, path: '/me/esim-gift-cards/plans', auth: 'user', query: { slug }, signal },
    EsimGiftPlans
  );
}
