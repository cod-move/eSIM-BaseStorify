import { useRouter } from 'expo-router';
import type { ReactNode } from 'react';
import { Pressable, View } from 'react-native';
import { useTranslations } from 'use-intl';

import { Icon, type IconName } from '@/components/ui/icon';
import { NavRow, RowGroup } from '@/components/ui/rows';
import { Text } from '@/components/ui/text';

/**
 * The eSIM module's places on the Account tab (patch P23): its quick tiles
 * (balance, rewards, invite, gift cards) along the top, the My eSIMs tile
 * beside Order History, its rows, and the titles of the groups the tab's
 * menus are sorted into: shopping & help, account & security, the app, and
 * the store's policies.
 */

/** A titled group of rows. */
export function MenuGroup({ title, children }: { title: string; children: ReactNode }) {
  return (
    <View className="gap-2">
      <Text variant="label" className="px-1 text-muted">
        {title}
      </Text>
      <RowGroup>{children}</RowGroup>
    </View>
  );
}

/** The groups' titles. */
export function useMenuGroupTitles() {
  const t = useTranslations('esim');
  return {
    shopping: t('menuShopping'),
    account: t('menuAccount'),
    app: t('menuApp'),
    policies: t('menuPolicies'),
  };
}

/**
 * The eSIM module's rows, each on its own so the tab can put it in its group.
 * Rows, not components: `RowGroup` draws a line before every element it gets.
 */
export function useEsimAccountRows() {
  const t = useTranslations('esim');
  const router = useRouter();
  return {
    esims: (
      <NavRow
        key="esims"
        icon="sim"
        title={t('title')}
        onPress={() => router.push('/account/esims')}
      />
    ),
    balance: (
      <NavRow
        key="balance"
        icon="wallet"
        title={t('balance')}
        onPress={() => router.push('/account/esims/balance')}
      />
    ),
    rewards: (
      <NavRow
        key="rewards"
        icon="star"
        title={t('rewardsCentre')}
        onPress={() => router.push('/account/esims/rewards')}
      />
    ),
    invite: (
      <NavRow
        key="invite"
        icon="share"
        title={t('inviteFriends')}
        onPress={() => router.push('/account/esims/referrals')}
      />
    ),
    giftCards: (
      <NavRow
        key="gift-cards"
        icon="tag"
        title={t('giftCards.title')}
        onPress={() => router.push('/account/esims/gift-cards')}
      />
    ),
    verification: (
      <NavRow
        key="verification"
        icon="check-circle"
        title={t('kycTitle')}
        onPress={() => router.push('/account/esims/verification')}
      />
    ),
  };
}

/** A tile with one of the app's icons in a tinted circle: the eSIM module has no pictures of its own. */
function IconTile({
  icon,
  label,
  onPress,
  size,
}: {
  icon: IconName;
  label: string;
  onPress: () => void;
  size: 'quick' | 'purchase';
}) {
  const quick = size === 'quick';
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      className={
        quick
          ? 'min-h-[76px] flex-1 items-center justify-center gap-2 rounded-lg bg-surface p-2 active:opacity-80'
          : 'min-h-20 flex-1 items-center justify-center gap-2 p-4 active:opacity-80'
      }>
      <View
        className={
          quick
            ? 'size-8 items-center justify-center rounded-full bg-surface-alt'
            : 'size-9 items-center justify-center rounded-full bg-surface-alt'
        }>
        <Icon name={icon} size={quick ? 18 : 20} colorClassName="accent-primary" />
      </View>
      <Text
        variant={quick ? 'chip' : 'subheading'}
        numberOfLines={quick ? 2 : 1}
        className="text-center">
        {label}
      </Text>
    </Pressable>
  );
}

/** The quick tiles along the top of the Account tab: balance, rewards, invite friends, gift cards. */
export function EsimQuickTiles() {
  const t = useTranslations('esim');
  const router = useRouter();
  return (
    <View className="flex-row gap-2.5">
      <IconTile
        size="quick"
        icon="wallet"
        label={t('balance')}
        onPress={() => router.push('/account/esims/balance')}
      />
      <IconTile
        size="quick"
        icon="star"
        label={t('rewardsCentre')}
        onPress={() => router.push('/account/esims/rewards')}
      />
      <IconTile
        size="quick"
        icon="share"
        label={t('inviteFriends')}
        onPress={() => router.push('/account/esims/referrals')}
      />
      <IconTile
        size="quick"
        icon="tag"
        label={t('giftCards.title')}
        onPress={() => router.push('/account/esims/gift-cards')}
      />
    </View>
  );
}

/** The My eSIMs purchase tile, before Order History. */
export function EsimPurchaseTile() {
  const t = useTranslations('esim');
  const router = useRouter();
  return (
    <IconTile
      size="purchase"
      icon="sim"
      label={t('title')}
      onPress={() => router.push('/account/esims')}
    />
  );
}
