import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { IntlProvider } from 'use-intl';

import { api } from '@/api/api';
import { changePassword } from '@/api/endpoints/me';
import { ChangePasswordSheet } from '@/features/account/change-password-form';
import { getMessages } from '@/i18n/messages';

jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn() }) }));
jest.mock('@/api/api', () => ({ api: { data: jest.fn() } }));
jest.mock('@/api/endpoints/me', () => ({ changePassword: jest.fn() }));
jest.mock('@/components/ui/toast', () => ({ useToast: () => ({ show: jest.fn() }) }));
jest.mock('@/features/auth/use-sign-out', () => ({ useSignOut: () => ({ signOut: jest.fn() }) }));
jest.mock('@/features/auth/screens/auth-sheet', () => ({ FormError: () => null }));
jest.mock('@/features/auth/password-policy', () => ({
  meetsPolicy: () => true,
  usePasswordChecklist: () => [],
  usePasswordPolicy: () => ({}),
}));
jest.mock('@/features/account/route-sheet', () => {
  const { Text, View } = jest.requireActual('react-native');
  return {
    RouteSheet: ({ title, footer, children }: Record<string, React.ReactNode>) => (
      <View>
        <Text>{title}</Text>
        {children}
        {footer}
      </View>
    ),
  };
});

async function open(hasPassword: boolean) {
  jest.mocked(api.data).mockResolvedValue({ hasPassword });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  await render(
    <QueryClientProvider client={client}>
      <IntlProvider locale="en" messages={getMessages('en')}>
        <ChangePasswordSheet />
      </IntlProvider>
    </QueryClientProvider>
  );
}

describe('the password sheet', () => {
  beforeEach(() => jest.mocked(changePassword).mockReset().mockResolvedValue({ mode: 'SET' }));

  it('asks no old password of an account that has none, and sends none', async () => {
    await open(false);
    await screen.findByText('Set Password');
    expect(screen.queryByLabelText('Old Password')).toBeNull();

    await act(async () => fireEvent.changeText(screen.getByLabelText('New Password'), 'Abcd1234'));
    await act(async () =>
      fireEvent.changeText(screen.getByLabelText('Confirm Password'), 'Abcd1234')
    );
    await act(async () => fireEvent.press(screen.getByRole('button', { name: 'Save' })));

    await waitFor(() => expect(changePassword).toHaveBeenCalledTimes(1));
    expect(jest.mocked(changePassword).mock.calls[0]?.[1]).toEqual({
      currentPassword: undefined,
      newPassword: 'Abcd1234',
    });
  });

  it('still asks for the old password of an account that has one', async () => {
    await open(true);
    await screen.findByLabelText('Old Password');
    await act(async () => fireEvent.press(screen.getByRole('button', { name: 'Save' })));
    expect(await screen.findByText('Enter your current password.')).toBeTruthy();
    expect(changePassword).not.toHaveBeenCalled();
  });
});
