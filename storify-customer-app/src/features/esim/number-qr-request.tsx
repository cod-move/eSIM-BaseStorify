import { useState } from 'react';
import { View } from 'react-native';
import { useTranslations } from 'use-intl';

import { Button } from '@/components/ui/button';
import { Sheet } from '@/components/ui/sheet';
import { Text } from '@/components/ui/text';
import { useToast } from '@/components/ui/toast';
import type { EsimNumberDetail } from '@/contracts/mobile/shop/v1/esim';

import { actionKey, useNumberError } from './number-money';
import { Panel } from './number-ui';
import { useEsimNumberAction } from './use-numbers';

/** A request still being worked on. */
const OPEN_QR = new Set(['queued', 'charging', 'pending', 'refunding', 'manual']);
const QR_STATES = [
  'queued',
  'charging',
  'pending',
  'refunding',
  'manual',
  'completed',
  'rejected',
  'failed',
] as const;
type QrState = (typeof QR_STATES)[number];
const isQrState = (state: string): state is QrState =>
  (QR_STATES as readonly string[]).includes(state);

/**
 * A new QR code for a number, at the foot of its Install tab: the fee comes
 * off the number's credit, and a person makes the code within about an hour.
 */
export function NumberQrRequest({ number }: { number: EsimNumberDetail }) {
  const t = useTranslations('esim.manage');
  const toast = useToast();
  const describe = useNumberError();
  const action = useEsimNumberAction(number.id);
  const [asking, setAsking] = useState(false);
  const [key, setKey] = useState(actionKey);
  const { latest, fee } = number.qr;
  const waiting = latest ? OPEN_QR.has(latest.state) : false;

  const submit = () =>
    action.mutate(
      { action: 'qr', body: { key } },
      {
        onSuccess: () => {
          setAsking(false);
          toast.show({ message: t('qrRequested') });
        },
        onError: (error: unknown) => toast.show({ message: describe(error) }),
      }
    );

  return (
    <Panel
      title={t('qr')}
      action={<Text variant="caption">{fee.amount > 0 ? fee.formatted : t('free')}</Text>}>
      <Text variant="caption">{t('qrHint')}</Text>
      {latest ? (
        <Text variant="caption" className={waiting ? 'text-link' : undefined}>
          {isQrState(latest.state) ? t(`qrState.${latest.state}`) : latest.state}
          {latest.note ? ` — ${latest.note}` : ''}
        </Text>
      ) : null}
      <Button
        label={t('qrRequest')}
        size="sm"
        variant="outline"
        disabled={number.blocked === true || waiting}
        onPress={() => {
          setKey(actionKey());
          setAsking(true);
        }}
      />
      <Sheet
        visible={asking}
        title={t('qrRequest')}
        onClose={() => setAsking(false)}
        footer={
          <View className="gap-3">
            <Button label={t('qrRequest')} loading={action.isPending} onPress={submit} />
            <Button label={t('cancel')} variant="secondary" onPress={() => setAsking(false)} />
          </View>
        }>
        <View className="gap-3">
          <Text variant="label">{number.display}</Text>
          <Text className="text-warning">{t('qrWarning')}</Text>
          {fee.amount > 0 ? (
            <Text className="text-muted">{t('qrFee', { fee: fee.formatted })}</Text>
          ) : null}
        </View>
      </Sheet>
    </Panel>
  );
}
