import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { openBrowserAsync } from 'expo-web-browser';
import { IntlProvider } from 'use-intl';

import type { EsimNumberOnSale, EsimNumberShop } from '@/contracts/mobile/shop/v1/esim';
import { NumberBuySheet } from '@/features/esim/number-buy-sheet';
import { getMessages } from '@/i18n/messages';

jest.mock('expo-web-browser', () => ({ openBrowserAsync: jest.fn() }));
jest.mock('expo-router', () => ({ useRouter: () => ({ push: jest.fn() }) }));
jest.mock('@/api/api', () => ({ api: { data: jest.fn() } }));
jest.mock('@/features/auth/use-session', () => ({ useSession: () => ({ user: null }) }));
jest.mock('@/features/config/use-config', () => ({
  useConfig: () => ({ data: { store: { websiteUrl: 'https://shop.example/' } } }),
}));
jest.mock('@/components/ui/toast', () => ({ useToast: () => ({ show: jest.fn() }) }));

it('lists the risks and opens the rates page in the shopper’s language', async () => {
  const shop = {
    risks: ['Calls are not supported in mainland China.'],
    recharge: {
      presetMinor: 500,
      minMinor: 100,
      maxMinor: 10000,
      currency: 'EUR',
      suggestions: [],
    },
    packetGroups: [],
    buyable: true,
    holdMinutes: 15,
  } as unknown as EsimNumberShop;
  const number = { id: 'n1', display: '+372 5555' } as unknown as EsimNumberOnSale;
  await render(
    <QueryClientProvider client={new QueryClient()}>
      <IntlProvider locale="zh" messages={getMessages('zh')}>
        <NumberBuySheet shop={shop} number={number} onClose={jest.fn()} />
      </IntlProvider>
    </QueryClientProvider>
  );
  expect(screen.getByText('Calls are not supported in mainland China.')).toBeTruthy();
  await fireEvent.press(screen.getByText('查看各国资费和适用功能'));
  expect(openBrowserAsync).toHaveBeenCalledWith('https://shop.example/zh/esim/numbers/rates');
});
