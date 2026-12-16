import { View } from 'react-native';
import { useFormatter, useTranslations } from 'use-intl';

import { Text } from '@/components/ui/text';
import type { EsimUsage, EsimUsagePackage } from '@/contracts/mobile/shop/v1/esim';

/**
 * What is left of the allowance: a bar and the store's own figures. An
 * unlimited plan shows only what has been used.
 */
export function UsageBar({ usage }: { usage: EsimUsage }) {
  const t = useTranslations('esim');

  if (usage.unlimited || usage.remainingPercent === undefined) {
    return (
      <Text variant="caption" className="text-muted">
        {t('usedOnly', { used: usage.used.formatted })}
      </Text>
    );
  }
  return (
    <View
      className="gap-1.5"
      accessible
      accessibilityLabel={t('remainingOf', {
        remaining: usage.remaining.formatted,
        total: usage.total.formatted,
      })}>
      <View className="h-2 overflow-hidden rounded-full bg-surface-alt">
        <View
          className="h-2 rounded-full bg-accent"
          style={{ width: `${usage.remainingPercent}%` }}
        />
      </View>
      <Text variant="caption" className="text-muted">
        {t('remainingOf', { remaining: usage.remaining.formatted, total: usage.total.formatted })}
      </Text>
    </View>
  );
}

/** The plan and each add-on on their own: what is left of each and its dates. */
export function UsagePackages({ packages }: { packages: EsimUsagePackage[] }) {
  const t = useTranslations('esim');
  const format = useFormatter();
  const day = (value: string) => format.dateTime(new Date(value), { dateStyle: 'medium' });
  const status = {
    new: t('packageStatusNew'),
    active: t('packageStatusActive'),
    depleted: t('packageStatusDepleted'),
    expired: t('packageStatusExpired'),
  };

  return (
    <View className="gap-2">
      <Text variant="label" className="text-muted">
        {t('packages')}
      </Text>
      {packages.map((pkg, index) => (
        <View key={index} className="gap-1.5 rounded-lg bg-background p-3">
          <View className="flex-row items-start gap-2">
            <Text variant="subheading" className="flex-1">
              {pkg.name ?? t('packages')}
            </Text>
            <Text variant="caption" className="text-muted">
              {status[pkg.status]}
            </Text>
          </View>
          {pkg.total && pkg.remaining && pkg.remainingPercent !== undefined ? (
            <>
              <View className="h-1.5 overflow-hidden rounded-full bg-surface-alt">
                <View
                  className="h-1.5 rounded-full bg-accent"
                  style={{ width: `${pkg.remainingPercent}%` }}
                />
              </View>
              <Text variant="caption" className="text-muted">
                {t('remainingOf', {
                  remaining: pkg.remaining.formatted,
                  total: pkg.total.formatted,
                })}
              </Text>
            </>
          ) : (
            <Text variant="caption" className="text-muted">
              {t('usedOnly', { used: pkg.used.formatted })}
            </Text>
          )}
          <Text variant="caption" className="text-muted">
            {pkg.startedAt
              ? t('packageDates', {
                  start: day(pkg.startedAt),
                  end: pkg.expiresAt ? day(pkg.expiresAt) : '…',
                })
              : t('packageNotStarted')}
          </Text>
        </View>
      ))}
    </View>
  );
}
