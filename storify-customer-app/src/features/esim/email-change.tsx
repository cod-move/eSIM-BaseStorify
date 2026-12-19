import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { useTranslations } from 'use-intl';

import { isApiError } from '@/api/errors';
import { Button } from '@/components/ui/button';
import { Sheet } from '@/components/ui/sheet';
import { Text } from '@/components/ui/text';
import { FieldLabel, TextField } from '@/components/ui/text-field';
import { useToast } from '@/components/ui/toast';
import { useErrorMessage } from '@/i18n/use-error-message';

import { useConfirmEmail, useSendEmailCode } from './use-email-change';

const REASONS = [
  'INVALID_EMAIL',
  'SAME_EMAIL',
  'EMAIL_TAKEN',
  'NOT_ALLOWED',
  'CODE_RESEND_WAIT',
  'CODE_TOO_MANY',
  'INVALID_CODE',
  'CODE_ATTEMPTS',
] as const;
type Reason = (typeof REASONS)[number];

/**
 * The profile's sign-in email, with "Change": the new address, then the code
 * mailed to it (POST /me/esim-email/code, then /me/esim-email). Other devices
 * are signed out and the old address is told.
 */
export function EsimEmailRow({ email }: { email: string }) {
  const t = useTranslations('esim');
  const tProfile = useTranslations('profile');
  const [open, setOpen] = useState(false);

  return (
    <View className="gap-1.5">
      <FieldLabel label={tProfile('email')} />
      <View className="flex-row items-center justify-between gap-3">
        <Text className="flex-1" numberOfLines={1}>
          {email}
        </Text>
        <Button
          label={t('emailChange')}
          variant="outline"
          size="sm"
          onPress={() => setOpen(true)}
        />
      </View>
      <Text variant="caption">{t('emailChangeNote')}</Text>
      {open ? <EmailChangeSheet current={email} onClose={() => setOpen(false)} /> : null}
    </View>
  );
}

function EmailChangeSheet({ current, onClose }: { current: string; onClose: () => void }) {
  const t = useTranslations('esim');
  const toast = useToast();
  const describe = useErrorMessage();
  const send = useSendEmailCode();
  const confirm = useConfirmEmail();
  const [email, setEmail] = useState('');
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [wait, setWait] = useState(0);

  useEffect(() => {
    if (wait <= 0) return;
    const timer = setTimeout(() => setWait((left) => left - 1), 1000);
    return () => clearTimeout(timer);
  }, [wait]);

  const explain = (error: unknown) => {
    const reason = isApiError(error) ? (error.reason as Reason | undefined) : undefined;
    setProblem(
      reason && REASONS.includes(reason) ? t(`emailChangeReasons.${reason}`) : describe(error)
    );
  };

  const ask = () => {
    setProblem(null);
    send.mutate(email.trim(), {
      onSuccess: (result) => {
        setSentTo(result.email);
        setCode('');
        setWait(result.resendAfterSeconds);
      },
      onError: explain,
    });
  };

  const finish = () => {
    setProblem(null);
    confirm.mutate(code.trim(), {
      onSuccess: (result) => {
        toast.show({ message: t('emailChanged', { email: result.email }) });
        onClose();
      },
      onError: explain,
    });
  };

  return (
    <Sheet
      visible
      title={t('emailChangeTitle')}
      onClose={onClose}
      onBack={
        sentTo
          ? () => {
              setSentTo(null);
              setProblem(null);
            }
          : undefined
      }
      footer={
        sentTo ? (
          <View className="gap-3">
            <Button
              label={t('emailChangeConfirm')}
              loading={confirm.isPending}
              disabled={!/^\d{6}$/.test(code.trim())}
              onPress={finish}
            />
            <Button
              label={
                wait > 0 ? t('emailChangeResendIn', { seconds: wait }) : t('emailChangeResend')
              }
              variant="ghost"
              disabled={wait > 0 || send.isPending}
              onPress={ask}
            />
          </View>
        ) : (
          <Button
            label={t('emailChangeSend')}
            loading={send.isPending}
            disabled={!email.trim()}
            onPress={ask}
          />
        )
      }>
      {sentTo ? (
        <View className="gap-3">
          <Text>{t('emailChangeSent', { email: sentTo })}</Text>
          <TextField
            label={t('emailChangeCode')}
            value={code}
            onChangeText={(value) => {
              setCode(value.replace(/\D/g, '').slice(0, 6));
              setProblem(null);
            }}
            keyboardType="number-pad"
            autoComplete="one-time-code"
            textContentType="oneTimeCode"
            error={problem ?? undefined}
          />
        </View>
      ) : (
        <View className="gap-3">
          <Text variant="caption">{t('emailChangeCurrent', { email: current })}</Text>
          <TextField
            label={t('emailChangeNew')}
            value={email}
            onChangeText={(value) => {
              setEmail(value);
              setProblem(null);
            }}
            keyboardType="email-address"
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="email"
            textContentType="emailAddress"
            error={problem ?? undefined}
          />
          <Text variant="caption">{t('emailChangeHint')}</Text>
        </View>
      )}
    </Sheet>
  );
}
