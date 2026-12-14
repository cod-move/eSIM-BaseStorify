import { useRouter } from 'expo-router';
import { useState } from 'react';
import { FlatList, Pressable, View } from 'react-native';
import { useTranslations } from 'use-intl';

import { useTabBarHeight } from '@/components/shell/tab-bar';
import { Button } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import { Reveal, useReveal } from '@/components/ui/motion';
import { Text } from '@/components/ui/text';
import type {
  EsimCodeSummary,
  EsimNumberSummary,
  EsimSummary,
} from '@/contracts/mobile/shop/v1/esim';

import { CodeList } from './code-list';
import { EsimStatus } from './esim-status';
import { InstallQrButton, InstallQrSheet, type InstallQrTarget } from './install-qr-sheet';
import { NumberList } from './number-list';
import { UsageBar } from './usage-bar';

/**
 * The shopper's eSIMs: one card each, 12 pt apart; their card codes and phone
 * numbers first, when they have any. Every eSIM and number has a QR button
 * that opens its install QR code in a sheet.
 */
export function EsimList({
  esims,
  numbers = [],
  codes = [],
}: {
  esims: EsimSummary[];
  numbers?: EsimNumberSummary[];
  codes?: EsimCodeSummary[];
}) {
  const router = useRouter();
  const tabBar = useTabBarHeight();
  const reveal = useReveal();
  const t = useTranslations('esim');
  const [qr, setQr] = useState<InstallQrTarget | null>(null);

  return (
    <>
      <FlatList
        data={esims}
        keyExtractor={(esim) => esim.id}
        className="flex-1 bg-background"
        contentContainerClassName="gap-3 px-4 pt-3"
        contentContainerStyle={{ paddingBottom: tabBar + 16 }}
        ListHeaderComponent={
          <>
            {codes.length ? (
              <CodeList codes={codes} withMore={numbers.length > 0 || esims.length > 0} />
            ) : null}
            {numbers.length ? (
              <NumberList numbers={numbers} withEsims={esims.length > 0} onShowQr={setQr} />
            ) : null}
            {codes.length && !numbers.length && esims.length ? (
              <Text variant="subheading" className="pb-3">
                {t('number.esimsTitle')}
              </Text>
            ) : null}
          </>
        }
        ListFooterComponent={
          <Button
            label={t('buyAnother')}
            variant="secondary"
            icon="globe"
            onPress={() => router.push('/esim')}
          />
        }
        renderItem={({ item, index }) => (
          <Reveal entering={reveal(index)}>
            <EsimCard
              esim={item}
              onPress={() =>
                router.push({ pathname: '/account/esims/[id]', params: { id: item.id } })
              }
              onQr={() => setQr({ kind: 'esim', id: item.id, title: item.remark ?? item.planName })}
            />
          </Reveal>
        )}
      />
      <InstallQrSheet target={qr} onClose={() => setQr(null)} />
    </>
  );
}

function EsimCard({
  esim,
  onPress,
  onQr,
}: {
  esim: EsimSummary;
  onPress: () => void;
  onQr: () => void;
}) {
  const t = useTranslations('esim');

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={esim.remark ?? esim.planName}
      onPress={onPress}
      className="gap-3 rounded-xl bg-surface p-4 active:opacity-80">
      <View className="flex-row items-start gap-3">
        {esim.emoji ? <Text variant="heading">{esim.emoji}</Text> : <Icon name="globe" size={24} />}
        <View className="flex-1 gap-0.5">
          <Text variant="subheading" numberOfLines={2}>
            {esim.remark ?? esim.planName}
          </Text>
          <Text variant="caption" className="text-muted" numberOfLines={1}>
            {esim.remark ? esim.planName : esim.destination}
            {esim.iccidEnd ? ` · ${t('iccidEnd', { digits: esim.iccidEnd })}` : ''}
          </Text>
        </View>
        {esim.status !== 'issuing' && esim.status !== 'failed' ? (
          <InstallQrButton label={t('showQr')} onPress={onQr} />
        ) : null}
        <Icon name="chevron-right" size={20} directional />
      </View>
      <EsimStatus status={esim.status} tone={esim.tone} />
      {esim.usage ? <UsageBar usage={esim.usage} /> : null}
    </Pressable>
  );
}
