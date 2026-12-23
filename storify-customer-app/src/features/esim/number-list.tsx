import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { useFormatter, useTranslations } from 'use-intl';

import { Icon, type IconName } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';
import type { EsimNumberSummary } from '@/contracts/mobile/shop/v1/esim';
import { cn } from '@/lib/cn';
import { storage } from '@/lib/storage';

import { InstallQrButton, type InstallQrTarget } from './install-qr-sheet';
import { Pill } from './number-ui';

/** Numbers shown at a time; the rest are a page away. */
export const NUMBERS_PER_PAGE = 10;
const VIEW_KEY = 'esim.numbers.view';

type NumbersView = 'cards' | 'list';

/**
 * The shopper's phone numbers in My eSIMs (NUM-06), above their data eSIMs:
 * ten to a page, as cards or a compact list (the shopper's choice, kept on
 * the phone), each opening the number's page, with a QR button that opens
 * its install QR code.
 */
export function NumberList({
  numbers,
  withEsims,
  onShowQr,
}: {
  numbers: EsimNumberSummary[];
  withEsims: boolean;
  onShowQr: (target: InstallQrTarget) => void;
}) {
  const t = useTranslations('esim.number');
  const te = useTranslations('esim');
  const router = useRouter();
  const [view, setView] = useState<NumbersView>(() =>
    storage.get(VIEW_KEY) === 'list' ? 'list' : 'cards'
  );
  const [page, setPage] = useState(1);
  const pages = Math.max(1, Math.ceil(numbers.length / NUMBERS_PER_PAGE));
  // The list may shrink under the page (a number released): show its last page.
  const current = Math.min(page, pages);
  const shown = numbers.slice((current - 1) * NUMBERS_PER_PAGE, current * NUMBERS_PER_PAGE);

  const choose = (next: NumbersView) => {
    setView(next);
    storage.set(VIEW_KEY, next);
  };
  const openNumber = (id: string) =>
    router.push({ pathname: '/account/esims/numbers/[id]', params: { id } });
  const showQr = (number: EsimNumberSummary) =>
    onShowQr({
      kind: 'number',
      id: number.id,
      title: number.remark ? `${number.display} · ${number.remark}` : number.display,
    });

  return (
    <View className="gap-3 pb-3">
      <View className="flex-row items-center justify-between gap-3">
        <Text variant="subheading">{t('listTitle')}</Text>
        <View className="flex-row rounded-lg border border-border p-0.5">
          <ViewChoice
            icon="grid"
            label={te('viewCards')}
            active={view === 'cards'}
            onPress={() => choose('cards')}
          />
          <ViewChoice
            icon="list"
            label={te('viewList')}
            active={view === 'list'}
            onPress={() => choose('list')}
          />
        </View>
      </View>
      {view === 'cards' ? (
        shown.map((number) => (
          <NumberCard
            key={number.id}
            number={number}
            onPress={() => openNumber(number.id)}
            onQr={() => showQr(number)}
          />
        ))
      ) : (
        <View className="rounded-xl bg-surface">
          {shown.map((number, index) => (
            <NumberRow
              key={number.id}
              number={number}
              first={index === 0}
              onPress={() => openNumber(number.id)}
              onQr={() => showQr(number)}
            />
          ))}
        </View>
      )}
      {pages > 1 ? (
        <View className="flex-row items-center justify-between gap-3">
          <PageButton
            label={te('previous')}
            disabled={current <= 1}
            onPress={() => setPage(current - 1)}
          />
          <Text variant="caption">{te('pageOf', { page: current, pages })}</Text>
          <PageButton
            label={te('next')}
            disabled={current >= pages}
            onPress={() => setPage(current + 1)}
          />
        </View>
      ) : null}
      {withEsims ? (
        <Text variant="subheading" className="pt-2">
          {t('esimsTitle')}
        </Text>
      ) : null}
    </View>
  );
}

function ViewChoice({
  icon,
  label,
  active,
  onPress,
}: {
  icon: IconName;
  label: string;
  active: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: active }}
      hitSlop={4}
      onPress={onPress}
      className={cn('flex-row items-center gap-1 rounded-md px-2 py-1', active && 'bg-background')}>
      <Icon name={icon} size={16} colorClassName={active ? 'accent-foreground' : 'accent-muted'} />
      <Text variant="caption" className={active ? 'text-foreground' : 'text-muted'}>
        {label}
      </Text>
    </Pressable>
  );
}

function PageButton({
  label,
  disabled,
  onPress,
}: {
  label: string;
  disabled: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      className={cn(
        'min-h-9 justify-center rounded-lg border border-border px-4 active:opacity-70',
        disabled && 'opacity-40'
      )}>
      <Text variant="caption" className="text-foreground">
        {label}
      </Text>
    </Pressable>
  );
}

const LEVEL_TEXT = { low: 'text-warning', empty: 'text-danger' } as const;

/** The remark, the credit (coloured when low or gone) and how long the number is kept. */
function NumberFacts({ number }: { number: EsimNumberSummary }) {
  const t = useTranslations('esim.number');
  const format = useFormatter();
  const kept = number.validUntil
    ? t('keptUntil', {
        date: format.dateTime(new Date(number.validUntil), { dateStyle: 'medium' }),
      })
    : null;
  const credit = number.balance ? t('balanceShort', { amount: number.balance.formatted }) : null;

  return (
    <Text variant="caption" numberOfLines={1}>
      {number.remark}
      {number.remark && credit ? ' · ' : null}
      {credit ? (
        <Text
          variant="caption"
          className={
            number.balanceLevel ? cn('font-semibold', LEVEL_TEXT[number.balanceLevel]) : undefined
          }>
          {credit}
        </Text>
      ) : null}
      {(number.remark || credit) && kept ? ' · ' : null}
      {kept}
    </Text>
  );
}

/** What a low or used-up credit means for the number; null when there is enough. */
function useCreditNotice(number: EsimNumberSummary) {
  const t = useTranslations('esim.number');
  if (!number.balanceLevel) return null;
  return number.balanceLevel === 'empty' ? t('creditEmpty') : t('creditLow');
}

function NumberCard({
  number,
  onPress,
  onQr,
}: {
  number: EsimNumberSummary;
  onPress: () => void;
  onQr: () => void;
}) {
  const t = useTranslations('esim.number');
  const te = useTranslations('esim');
  const notice = useCreditNotice(number);

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[number.display, number.remark, notice].filter(Boolean).join(', ')}
      onPress={onPress}
      className="gap-3 rounded-xl bg-surface p-4 active:opacity-80">
      <View className="flex-row items-start gap-3">
        <Icon name="phone" size={24} />
        <View className="flex-1 gap-0.5">
          <Text variant="subheading" className="font-mono" numberOfLines={1}>
            {number.display}
          </Text>
          <NumberFacts number={number} />
        </View>
        <InstallQrButton label={te('showQr')} onPress={onQr} />
        <Icon name="chevron-right" size={20} directional />
      </View>
      <Pill
        label={number.blocked ? t('blocked') : (notice ?? t('active'))}
        danger={number.blocked === true || number.balanceLevel === 'empty'}
        warning={number.balanceLevel === 'low'}
      />
    </Pressable>
  );
}

function NumberRow({
  number,
  first,
  onPress,
  onQr,
}: {
  number: EsimNumberSummary;
  first: boolean;
  onPress: () => void;
  onQr: () => void;
}) {
  const t = useTranslations('esim.number');
  const te = useTranslations('esim');
  const notice = useCreditNotice(number);

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[number.display, number.remark, notice].filter(Boolean).join(', ')}
      onPress={onPress}
      className={cn(
        'flex-row items-center gap-2 px-4 py-2.5 active:opacity-80',
        !first && 'border-t border-border'
      )}>
      <View className="flex-1 gap-0.5">
        <View className="flex-row items-center gap-2">
          <Text className="font-mono font-semibold" numberOfLines={1}>
            {number.display}
          </Text>
          {number.blocked ? (
            <Text variant="caption" className="text-danger">
              {t('blocked')}
            </Text>
          ) : null}
        </View>
        <NumberFacts number={number} />
        {notice && number.balanceLevel ? (
          <Text variant="caption" className={cn('font-semibold', LEVEL_TEXT[number.balanceLevel])}>
            {notice}
          </Text>
        ) : null}
      </View>
      <InstallQrButton label={te('showQr')} onPress={onQr} />
      <Icon name="chevron-right" size={18} directional />
    </Pressable>
  );
}
