import { useRouter } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { useTranslations } from 'use-intl';

import { isApiError } from '@/api/errors';
import { Button } from '@/components/ui/button';
import { PasswordField } from '@/components/ui/password-field';
import { Text } from '@/components/ui/text';
import { useToast } from '@/components/ui/toast';
import { FormError } from '@/features/auth/screens/auth-sheet';
import {
  meetsPolicy,
  usePasswordChecklist,
  usePasswordPolicy,
} from '@/features/auth/password-policy';
import { useHasPassword } from '@/features/esim/use-has-password'; // [esim-patch] P96
import { useErrorMessage } from '@/i18n/use-error-message';

import { RouteSheet } from './route-sheet';
import { useChangePassword } from './use-me';

type Field = 'current' | 'next' | 'confirm';

/** Where the store's refusal belongs: under a field, or over the form. */
const FIELD_OF_REASON: Partial<Record<string, Field>> = {
  CURRENT_PASSWORD_REQUIRED: 'current',
  CURRENT_PASSWORD_INCORRECT: 'current',
  SAME_PASSWORD: 'next',
  PASSWORD_POLICY: 'next',
};

/** The Change Password sheet, with the store's password rules under the new one. */
export function ChangePasswordSheet() {
  const t = useTranslations('security');
  const tEsim = useTranslations('esim'); // [esim-patch] P96
  const { checking, hasPassword, markSet } = useHasPassword(); // [esim-patch] P96
  const router = useRouter();
  const toast = useToast();
  const describe = useErrorMessage();
  const policy = usePasswordPolicy();
  const change = useChangePassword();

  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({});
  const [formError, setFormError] = useState<string>();
  const rules = usePasswordChecklist(next);

  const save = () => {
    const found: Partial<Record<Field, string>> = {};
    if (hasPassword && !current) found.current = t('currentRequired');
    if (!meetsPolicy(next, policy)) found.next = t('policyBroken');
    if (next !== confirm) found.confirm = t('mismatch');
    setErrors(found);
    setFormError(undefined);
    if (Object.keys(found).length > 0) return;

    change.mutate(
      // [esim-patch] P96 an account without a password sends no old one
      { currentPassword: hasPassword ? current : undefined, newPassword: next },
      {
        onSuccess: () => {
          toast.show({ message: hasPassword ? t('changed') : tEsim('passwordSetDone') }); // [esim-patch] P96
          markSet(); // [esim-patch] P96
          router.back();
        },
        onError: (error) => {
          const field = isApiError(error) ? FIELD_OF_REASON[error.reason ?? ''] : undefined;
          if (field === 'current') markSet(); // [esim-patch] P96 one was set meanwhile
          if (field) setErrors({ [field]: describe(error) });
          else setFormError(describe(error));
        },
      }
    );
  };

  return (
    <RouteSheet
      title={hasPassword ? t('changePassword') : tEsim('passwordSet')} // [esim-patch] P96
      footer={
        <Button
          label={t('save')}
          variant="accent"
          loading={change.isPending || checking} // [esim-patch] P96
          onPress={save}
          className="self-end px-10"
        />
      }>
      <View className="gap-4">
        {/* [esim-patch] P96 */}
        <Text variant="subheading">
          {hasPassword ? t('passwordIntro') : tEsim('passwordSetHint')}
        </Text>
        <FormError message={formError} />
        {/* [esim-patch] P96 */}
        {hasPassword && !checking ? (
          <PasswordField
            label={t('currentPassword')}
            value={current}
            onChangeText={setCurrent}
            error={errors.current}
            autoComplete="current-password"
            textContentType="password"
          />
        ) : null}
        <PasswordField
          label={t('newPassword')}
          value={next}
          onChangeText={setNext}
          error={errors.next}
          rules={rules}
          autoComplete="new-password"
          textContentType="newPassword"
        />
        <PasswordField
          label={t('confirmPassword')}
          value={confirm}
          onChangeText={setConfirm}
          error={errors.confirm}
          autoComplete="new-password"
          textContentType="newPassword"
        />
        <Text variant="caption">{t('otherDevices')}</Text>
      </View>
    </RouteSheet>
  );
}
