import { useTranslations } from 'use-intl';

import { Text } from '@/components/ui/text';

import { useEsimCashback } from './use-account';

/**
 * "Pay for eSIMs with balance, get 5% back": the store's cashback for paying with the
 * balance (the website's components/esim/cashback-tip.tsx). Nothing while the
 * store does not offer it; at checkout, nothing either for a cart that would
 * not earn it.
 */
export function CashbackTip({ place }: { place: 'checkout' | 'wallet' }) {
  const t = useTranslations('esim');
  const offer = useEsimCashback().data;
  if (!offer?.percent || (place === 'checkout' && offer.cart === false)) return null;
  return (
    <Text variant="caption" className="text-success">
      {t('cashbackTip', { percent: offer.percent })}
    </Text>
  );
}
