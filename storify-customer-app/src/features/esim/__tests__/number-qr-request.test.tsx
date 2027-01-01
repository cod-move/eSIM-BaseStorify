import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { IntlProvider } from 'use-intl';

import type { EsimNumberDetail } from '@/contracts/mobile/shop/v1/esim';
import { NumberDetailView } from '@/features/esim/number-detail';
import { getMessages } from '@/i18n/messages';

const mockMutate = jest.fn();
jest.mock('expo-router', () => ({ useRouter: () => ({ replace: jest.fn() }) }));
jest.mock('@/components/shell/tab-bar', () => ({ useTabBarHeight: () => 0 }));
jest.mock('@/components/ui/toast', () => ({ useToast: () => ({ show: jest.fn() }) }));
jest.mock('@/features/esim/number-balance', () => ({ NumberBalanceTab: () => null }));
jest.mock('@/features/esim/number-diagnose', () => ({ NumberDiagnoseTab: () => null }));
jest.mock('@/features/esim/number-history', () => ({ NumberHistoryTab: () => null }));
jest.mock('@/features/esim/number-install', () => ({ NumberInstallTab: () => null }));
jest.mock('@/features/esim/number-services-tab', () => ({ NumberServicesTab: () => null }));
jest.mock('@/features/esim/use-numbers', () => ({
  useEsimNumberAction: () => ({ mutate: mockMutate, isPending: false }),
  useEsimNumberStatement: () => ({ mutate: jest.fn(), isPending: false }),
  useSetEsimNumberRemark: () => ({ mutate: jest.fn(), isPending: false }),
}));

const number = {
  id: 'n1',
  display: '+372 5555',
  msisdn: '3725555',
  pending: [],
  qr: { enabled: true, fee: { amount: 0, formatted: '€0' } },
} as unknown as EsimNumberDetail;

it('asks for a new QR code on the Install tab, and no longer on Manage', async () => {
  await render(
    <IntlProvider locale="zh" timeZone="UTC" messages={getMessages('zh')}>
      <NumberDetailView number={number} />
    </IntlProvider>
  );
  await act(async () => fireEvent.press(screen.getByText('管理')));
  expect(screen.queryByText(/每个二维码合计最多可使用 10 次/)).toBeNull();

  await act(async () => fireEvent.press(screen.getByText('安装')));
  expect(screen.getByText(/每个二维码合计最多可使用 10 次/)).toBeTruthy();
  await act(async () => fireEvent.press(screen.getByRole('button', { name: '申请新二维码' })));
  const buttons = screen.getAllByRole('button', { name: '申请新二维码' });
  await act(async () => fireEvent.press(buttons[buttons.length - 1]!));
  expect(mockMutate.mock.calls[0]?.[0]).toMatchObject({ action: 'qr' });
});
