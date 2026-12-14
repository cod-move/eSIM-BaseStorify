import { useRouter } from 'expo-router';
import { ActivityIndicator, Pressable, View } from 'react-native';
import { useTranslations } from 'use-intl';

import { Button } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import { Sheet } from '@/components/ui/sheet';
import { Text } from '@/components/ui/text';
import { useErrorMessage } from '@/i18n/use-error-message';

import { InstallCard } from './esim-detail';
import { NumberInstallTab } from './number-install';
import { useEsim } from './use-esims';
import { useEsimNumber } from './use-numbers';

/** What the QR button on a My eSIMs row opens. */
export type InstallQrTarget = { kind: 'esim' | 'number'; id: string; title: string };

/**
 * The QR icon on a My eSIMs row (an eSIM or a number). It sits inside the
 * row's own button and takes the press for itself.
 */
export function InstallQrButton({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={8}
      onPress={onPress}
      className="size-9 items-center justify-center rounded-full active:opacity-60">
      <Icon name="qr" size={22} colorClassName="accent-muted" />
    </Pressable>
  );
}

/**
 * The install QR code of one eSIM or number, read with its page's own query
 * when the sheet opens (so opening the page afterwards is instant), shown as
 * the page shows it: one-tap install, the QR code, the codes to copy.
 */
export function InstallQrSheet({
  target,
  onClose,
}: {
  target: InstallQrTarget | null;
  onClose: () => void;
}) {
  const t = useTranslations('esim');
  const router = useRouter();
  const open = () => {
    if (!target) return;
    onClose();
    if (target.kind === 'esim')
      router.push({ pathname: '/account/esims/[id]', params: { id: target.id } });
    else router.push({ pathname: '/account/esims/numbers/[id]', params: { id: target.id } });
  };

  return (
    <Sheet
      visible={target !== null}
      onClose={onClose}
      title={t('showQr')}
      size="tall"
      footer={
        target ? <Button label={t('openDetails')} variant="secondary" onPress={open} /> : null
      }>
      {target ? (
        <View className="gap-3 pb-4">
          <Text variant="caption" numberOfLines={2}>
            {target.title}
          </Text>
          {target.kind === 'esim' ? <EsimQr id={target.id} /> : <NumberQr id={target.id} />}
        </View>
      ) : null}
    </Sheet>
  );
}

function EsimQr({ id }: { id: string }) {
  const query = useEsim(id);
  if (!query.data) return <Pending error={query.error} onRetry={() => void query.refetch()} />;
  return query.data.install ? (
    <InstallCard install={query.data.install} prominent={query.data.canInstall} />
  ) : (
    <NoCode />
  );
}

function NumberQr({ id }: { id: string }) {
  const query = useEsimNumber(id);
  if (!query.data) return <Pending error={query.error} onRetry={() => void query.refetch()} />;
  return query.data.install ? <NumberInstallTab install={query.data.install} /> : <NoCode />;
}

function Pending({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  const t = useTranslations('esim');
  const describe = useErrorMessage();
  if (!error) {
    return (
      <View className="items-center py-10">
        <ActivityIndicator />
      </View>
    );
  }
  return (
    <View className="gap-3 py-4">
      <Text className="text-danger">{describe(error)}</Text>
      <Button label={t('retry')} variant="secondary" onPress={onRetry} />
    </View>
  );
}

function NoCode() {
  const t = useTranslations('esim');
  return <Text className="py-4 text-muted">{t('qrNone')}</Text>;
}
