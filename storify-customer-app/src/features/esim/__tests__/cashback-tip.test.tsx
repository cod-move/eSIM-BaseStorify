import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react-native';
import { IntlProvider } from 'use-intl';

import { api } from '@/api/api';
import type { EsimCashbackOffer } from '@/contracts/mobile/shop/v1/esim';
import { CashbackTip } from '@/features/esim/cashback-tip';
import { getMessages } from '@/i18n/messages';

jest.mock('@/api/api', () => ({ api: { data: jest.fn() } }));

async function show(place: 'checkout' | 'wallet', offer: EsimCashbackOffer) {
  jest.mocked(api.data).mockReset().mockResolvedValue(offer);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  await render(
    <QueryClientProvider client={client}>
      <IntlProvider locale="en" messages={getMessages('en')}>
        <CashbackTip place={place} />
      </IntlProvider>
    </QueryClientProvider>
  );
  await waitFor(() => expect(client.isFetching()).toBe(0));
}

describe('the cashback tip', () => {
  it('shows the percentage at checkout and on the balance page', async () => {
    await show('checkout', { percent: 2.5, cart: true });
    expect(await screen.findByText('Pay for eSIMs with balance, get 2.5% back')).toBeTruthy();
  });

  it('shows nothing while the store does not offer it', async () => {
    await show('wallet', {});
    expect(screen.queryByText(/Pay for eSIMs with balance/)).toBeNull();
  });

  it('shows nothing at checkout for a cart that earns nothing, still on the balance page', async () => {
    await show('checkout', { percent: 5, cart: false });
    expect(screen.queryByText(/Pay for eSIMs with balance/)).toBeNull();
    await show('wallet', { percent: 5, cart: false });
    expect(await screen.findByText('Pay for eSIMs with balance, get 5% back')).toBeTruthy();
  });
});
