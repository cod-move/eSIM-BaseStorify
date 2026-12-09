import { useQuery } from '@tanstack/react-query';
import { useEffect } from 'react';
import { View } from 'react-native';
import { useTranslations } from 'use-intl';

import { api } from '@/api/api';
import { STALE } from '@/api/query-client';
import { Chip } from '@/components/ui/chip';
import { Text } from '@/components/ui/text';
import { EsimPayCurrencies } from '@/contracts/mobile/shop/v1/esim';
import type { Money } from '@/contracts/mobile/shop/v1';
import { useLocale } from '@/i18n/locale-store';

import { choosePayCurrency, useChosenExtension, useChosenPayCurrency } from './extension-choice';

/**
 * Paying an eSIM gateway in another currency: the store offers some besides
 * USD (Admin → eSIM → Pricing). Under the payment methods, when the eSIM
 * method chosen takes them, the shopper picks one and sees what it comes to;
 * the sheet and the payment page are started in it. The order stays in USD.
 */

/** The store's default is applied once per app run; after that the shopper's pick stands. */
let seeded = false;

function usePayCurrencies() {
  const locale = useLocale();
  return useQuery({
    queryKey: ['esim-pay-currencies', locale],
    queryFn: ({ signal }) =>
      api.data({ locale, path: '/esim/pay-currencies', auth: 'optional', signal }, EsimPayCurrencies),
    staleTime: STALE.public,
  });
}

/** Rounded up to the cent, as the store converts it. */
function convert(amount: number, perUsd: number) {
  return Math.ceil(Number((Math.round(amount * 100) * perUsd).toFixed(6))) / 100;
}

export function EsimPayCurrency({ method, dueNow }: { method: string | undefined; dueNow: Money }) {
  const t = useTranslations('esim');
  const locale = useLocale();
  const offer = usePayCurrencies().data;
  const choice = useChosenExtension();
  const picked = useChosenPayCurrency();
  const code = method === 'extension' && choice && choice.kind !== 'crypto' ? choice.code : null;
  const options = code && offer ? offer.currencies.filter((entry) => entry.methods.includes(code)) : [];
  const current = options.find((entry) => entry.code === picked) ?? null;

  // First the store's default. A pick this method does not take shows (and is paid) as USD:
  // the store falls back the same way, and the pick comes back with a method that takes it.
  useEffect(() => {
    if (!offer || seeded) return;
    seeded = true;
    if (offer.defaultCurrency !== 'USD') choosePayCurrency(offer.defaultCurrency);
  }, [offer]);

  if (!code || !options.length || dueNow.currency !== 'USD') return null;
  const format = (amount: number, currency: string) =>
    new Intl.NumberFormat(locale, { style: 'currency', currency }).format(amount);
  return (
    <View className="gap-2 py-3">
      <View className="flex-row flex-wrap items-center gap-2">
        <Text variant="subheading">{t('payCurrency.label')}</Text>
        {['USD', ...options.map((entry) => entry.code)].map((entry) => (
          <Chip
            key={entry}
            label={entry}
            selected={(current?.code ?? 'USD') === entry}
            onPress={() => choosePayCurrency(entry === 'USD' ? null : entry)}
          />
        ))}
      </View>
      {current && dueNow.amount > 0 ? (
        <View className="gap-1">
          <Text variant="subheading">
            {t('payCurrency.amount', { amount: format(convert(dueNow.amount, current.perUsd), current.code) })}
          </Text>
          <Text variant="body" className="text-muted">
            {t('payCurrency.rate', {
              rate: current.perUsd.toFixed(4),
              code: current.code,
              usd: dueNow.formatted,
            })}
          </Text>
        </View>
      ) : null}
    </View>
  );
}
