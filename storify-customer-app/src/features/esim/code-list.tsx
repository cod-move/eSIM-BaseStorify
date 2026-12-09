import { setStringAsync } from 'expo-clipboard';
import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { useFormatter, useTranslations } from 'use-intl';

import { Icon } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';
import { useToast } from '@/components/ui/toast';
import type { EsimCodeSummary } from '@/contracts/mobile/shop/v1/esim';

import { useRevealEsimCode } from './use-codes';

/**
 * The shopper's card codes in My eSIMs, above their numbers and eSIMs: each
 * with its last characters until they tap to show it, then the code (tap to
 * copy) and how to use it.
 */
export function CodeList({ codes, withMore }: { codes: EsimCodeSummary[]; withMore: boolean }) {
  const t = useTranslations('esim.codes');

  return (
    <View className="gap-3 pb-3">
      <Text variant="subheading">{t('listTitle')}</Text>
      {codes.map((code) => (
        <CodeCard key={code.id} code={code} />
      ))}
      {withMore ? <View className="h-2" /> : null}
    </View>
  );
}

function CodeCard({ code }: { code: EsimCodeSummary }) {
  const t = useTranslations('esim.codes');
  const format = useFormatter();
  const toast = useToast();
  const reveal = useRevealEsimCode();
  const [shown, setShown] = useState<string | null>(null);

  const onPress = () => {
    if (shown) {
      void setStringAsync(shown).then(() => toast.show({ message: t('copied') }));
      return;
    }
    reveal.mutate(code.id, {
      onSuccess: (result) => setShown(result.code),
      onError: () => toast.show({ message: t('failed') }),
    });
  };

  return (
    <View className="gap-2 rounded-xl bg-surface p-4">
      <View className="flex-row items-start gap-3">
        <Icon name="tag" size={24} />
        <View className="flex-1 gap-0.5">
          <Text variant="subheading" numberOfLines={2}>
            {code.name}
          </Text>
          <Text variant="caption" className="text-muted" numberOfLines={1}>
            {[
              t('order', { number: code.orderNumber }),
              code.soldAt ? format.dateTime(new Date(code.soldAt), { dateStyle: 'medium' }) : null,
            ]
              .filter(Boolean)
              .join(' · ')}
          </Text>
        </View>
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={shown ? t('copy') : t('show')}
        onPress={onPress}
        disabled={reveal.isPending}
        className="flex-row items-center gap-2 rounded-lg bg-background px-3 py-2 active:opacity-80">
        <Text className="flex-1 font-mono" selectable={Boolean(shown)}>
          {shown ?? code.hint}
        </Text>
        <Text variant="caption" className="text-primary">
          {reveal.isPending ? t('showing') : shown ? t('copy') : t('show')}
        </Text>
      </Pressable>
      {shown && code.instructions ? (
        <Text variant="caption" className="text-muted">
          {code.instructions}
        </Text>
      ) : null}
    </View>
  );
}
