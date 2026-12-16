import { setStringAsync } from 'expo-clipboard';
import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { useFormatter, useTranslations } from 'use-intl';

import { isApiError } from '@/api/errors';
import { useTabBarHeight } from '@/components/shell/tab-bar';
import { Button } from '@/components/ui/button';
import { Chip } from '@/components/ui/chip';
import { Icon } from '@/components/ui/icon';
import { SegmentedTabs } from '@/components/ui/segmented-tabs';
import { Sheet } from '@/components/ui/sheet';
import { Stepper } from '@/components/ui/stepper';
import { Text } from '@/components/ui/text';
import { TextField } from '@/components/ui/text-field';
import { useToast } from '@/components/ui/toast';
import type {
  EsimGiftCard,
  EsimGiftCards,
  EsimGiftCheck,
  EsimGiftPlans,
} from '@/contracts/mobile/shop/v1/esim';
import { useSetCartLine } from '@/features/cart/use-cart';
import { useErrorMessage } from '@/i18n/use-error-message';

import {
  giftPlanSearchable,
  useCancelEsimGiftCard,
  useCheckEsimGiftCard,
  useEsimGiftPlans,
  useRedeemEsimGiftCard,
  useRevealEsimGiftCard,
} from './use-gift-cards';
import { centsOf } from './wallet-view';

type Tab = 'redeem' | 'buy' | 'mine';
type Kind = EsimGiftCard['kind'];
type PlanVariant = EsimGiftPlans['products'][number]['variants'][number];

/**
 * Gift cards (the website's /account/esims/gift-cards): redeem a code, buy a
 * card (a cart line paid on its own at checkout), and the cards the shopper
 * bought or redeemed — a bought card's code shown on tap, and cancelled while
 * nobody redeemed it.
 */
export function GiftCardsView({ data }: { data: EsimGiftCards }) {
  const t = useTranslations('esim.giftCards');
  const tabBar = useTabBarHeight();
  const [tab, setTab] = useState<Tab>('redeem');
  const tabs = [
    { value: 'redeem' as const, label: t('tabRedeem') },
    ...(data.shop.enabled && data.shop.product
      ? [{ value: 'buy' as const, label: t('tabBuy') }]
      : []),
    {
      value: 'mine' as const,
      label: t('tabMine'),
      count: data.bought.length + data.redeemed.length,
    },
  ];

  return (
    <ScrollView
      className="flex-1 bg-background"
      contentContainerClassName="gap-4 px-4 pt-3"
      contentContainerStyle={{ paddingBottom: tabBar + 16 }}
      keyboardShouldPersistTaps="handled">
      <Text variant="caption" className="text-muted">
        {t('description')}
      </Text>
      <SegmentedTabs tabs={tabs} value={tab} onChange={setTab} label={t('title')} />
      {tab === 'redeem' ? <RedeemPanel /> : null}
      {tab === 'buy' ? <BuyPanel shop={data.shop} /> : null}
      {tab === 'mine' ? <MinePanel data={data} /> : null}
    </ScrollView>
  );
}

function kindLabel(t: (key: 'kindBalance' | 'kindPlan' | 'kindNumber') => string, kind: Kind) {
  return kind === 'balance' ? t('kindBalance') : kind === 'plan' ? t('kindPlan') : t('kindNumber');
}

/** The refusal's own words for the API's reasons; anything else as the app says errors. */
function useGiftRefusal() {
  const t = useTranslations('esim.giftCards');
  const describe = useErrorMessage();
  return (error: unknown) => {
    const reason = isApiError(error) ? error.reason : undefined;
    switch (reason) {
      case 'NOT_FOUND':
        return t('refusedNotFound');
      case 'USED':
        return t('refusedUsed');
      case 'CANCELLED':
        return t('refusedCancelled');
      case 'EXPIRED':
        return t('refusedExpired');
      case 'BUSY':
        return t('refusedBusy');
      default:
        return describe(error);
    }
  };
}

function RedeemPanel() {
  const t = useTranslations('esim.giftCards');
  const format = useFormatter();
  const router = useRouter();
  const toast = useToast();
  const refusal = useGiftRefusal();
  const check = useCheckEsimGiftCard();
  const redeem = useRedeemEsimGiftCard();
  const [code, setCode] = useState('');
  const [found, setFound] = useState<EsimGiftCheck | null>(null);
  const [done, setDone] = useState<Kind | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const onCheck = () => {
    setProblem(null);
    setDone(null);
    check.mutate(code, {
      onSuccess: setFound,
      onError: (error: unknown) => {
        setFound(null);
        setProblem(refusal(error));
      },
    });
  };

  const onRedeem = () => {
    redeem.mutate(code, {
      onSuccess: (result) => {
        setFound(null);
        setCode('');
        setDone(result.kind);
        toast.show({ message: t('redeemedToast') });
      },
      onError: (error: unknown) => setProblem(refusal(error)),
    });
  };

  return (
    <View className="gap-3 rounded-xl bg-surface p-4">
      <Text variant="subheading">{t('redeem')}</Text>
      <TextField
        label={t('code')}
        value={code}
        onChangeText={(value) => {
          setCode(value.toUpperCase());
          setFound(null);
          setProblem(null);
        }}
        autoCapitalize="characters"
        autoCorrect={false}
        on="surface"
        placeholder="XXXX-XXXX-XXXX-XXXX"
        error={problem ?? undefined}
      />
      {found ? (
        <View className="gap-1 rounded-lg bg-background p-3">
          <Text variant="caption" className="text-muted">
            {kindLabel(t, found.kind)}
          </Text>
          <Text variant="subheading">
            {found.kind === 'balance'
              ? t('givesBalance', { amount: found.value.formatted })
              : found.title}
          </Text>
          {found.message ? <Text className="italic">“{found.message}”</Text> : null}
          <Text variant="caption" className="text-muted">
            {t('validUntil', {
              date: format.dateTime(new Date(found.expiresAt), { dateStyle: 'medium' }),
            })}
          </Text>
        </View>
      ) : null}
      {found ? (
        <Button label={t('redeemNow')} loading={redeem.isPending} onPress={onRedeem} />
      ) : (
        <Button
          label={t('check')}
          variant="secondary"
          disabled={code.trim().length < 8}
          loading={check.isPending}
          onPress={onCheck}
        />
      )}
      {done ? (
        <View className="gap-2 rounded-lg bg-background p-3">
          <Text>
            {done === 'balance'
              ? t('redeemedBalanceShort')
              : done === 'number'
                ? t('redeemedNumber')
                : t('redeemedPlan')}
          </Text>
          <Button
            label={done === 'balance' ? t('seeBalance') : t('seeEsims')}
            variant="outline"
            onPress={() =>
              router.push(done === 'balance' ? '/account/esims/balance' : '/account/esims')
            }
          />
        </View>
      ) : null}
    </View>
  );
}

function BuyPanel({ shop }: { shop: EsimGiftCards['shop'] }) {
  const t = useTranslations('esim.giftCards');
  const router = useRouter();
  const toast = useToast();
  const describe = useErrorMessage();
  const setLine = useSetCartLine();
  const [kind, setKind] = useState<Kind>(shop.kinds[0] ?? 'balance');
  const [text, setText] = useState(
    shop.presets[1]?.amount.toFixed(2) ?? shop.presets[0]?.amount.toFixed(2) ?? ''
  );
  const [plan, setPlan] = useState<{ variant: PlanVariant; title: string } | null>(null);
  const [days, setDays] = useState(1);
  const [message, setMessage] = useState('');

  const cents = centsOf(text);
  const minCents = Math.round(shop.min.amount * 100);
  const maxCents = Math.round(shop.max.amount * 100);
  const amountOk = cents !== null && cents >= minCents && cents <= maxCents;
  const numbersOk = shop.numbers.inStock > 0;
  const ready = kind === 'balance' ? amountOk : kind === 'plan' ? plan !== null : numbersOk;

  const buy = () => {
    if (!ready || !shop.product) return;
    const note = message.trim() ? { message: message.trim() } : {};
    const giftCard =
      kind === 'balance'
        ? { kind, amount: cents, ...note }
        : kind === 'plan' && plan
          ? {
              kind,
              variantId: plan.variant.variantId,
              ...(plan.variant.perDay ? { days } : {}),
              ...note,
            }
          : { kind, ...note };
    setLine.mutate(
      { ...shop.product, quantity: 1, lineAttributes: { giftCard } },
      {
        onSuccess: () => router.push('/cart'),
        onError: (error: unknown) => toast.show({ message: describe(error) }),
      }
    );
  };

  return (
    <View className="gap-3 rounded-xl bg-surface p-4">
      <Text variant="subheading">{t('buy')}</Text>
      <Text variant="caption" className="text-muted">
        {t('buyHint', { days: shop.expiryDays })}
      </Text>
      {shop.kinds.length > 1 ? (
        <View className="flex-row flex-wrap gap-2">
          {shop.kinds.map((value) => (
            <Chip
              key={value}
              label={kindLabel(t, value)}
              selected={kind === value}
              onPress={() => setKind(value)}
            />
          ))}
        </View>
      ) : null}

      {kind === 'balance' ? (
        <>
          <Text variant="caption" className="text-muted">
            {t('kindBalanceHint')}
          </Text>
          <View className="flex-row flex-wrap gap-2">
            {shop.presets.map((preset) => (
              <Chip
                key={preset.formatted}
                label={preset.formatted}
                selected={cents === Math.round(preset.amount * 100)}
                onPress={() => setText(preset.amount.toFixed(2))}
              />
            ))}
          </View>
          <TextField
            label={t('amount')}
            value={text}
            onChangeText={setText}
            keyboardType="decimal-pad"
            on="surface"
            hint={t('amountRange', { min: shop.min.formatted, max: shop.max.formatted })}
            error={
              text && !amountOk
                ? t('amountRange', { min: shop.min.formatted, max: shop.max.formatted })
                : undefined
            }
          />
        </>
      ) : null}

      {kind === 'plan' ? (
        <PlanPicker
          chosen={plan}
          onChoose={(choice) => {
            setPlan(choice);
            setDays(choice?.variant.perDay?.defaultDays ?? 1);
          }}
          days={days}
          onDays={setDays}
        />
      ) : null}

      {kind === 'number' ? (
        <View className="gap-1 rounded-lg bg-background p-3">
          <Text>{numbersOk ? t('numberHint') : t('numberNone')}</Text>
          {numbersOk && shop.numbers.price ? (
            <Text variant="subheading">{t('youPay', { price: shop.numbers.price.formatted })}</Text>
          ) : null}
        </View>
      ) : null}

      <TextField
        label={t('message')}
        value={message}
        onChangeText={(value) => setMessage(value.slice(0, 300))}
        multiline
        on="surface"
      />
      <Text variant="caption" className="text-muted">
        {t('aloneNote')}
      </Text>
      <Button label={t('addToCart')} disabled={!ready} loading={setLine.isPending} onPress={buy} />
    </View>
  );
}

function PlanPicker({
  chosen,
  onChoose,
  days,
  onDays,
}: {
  chosen: { variant: PlanVariant; title: string } | null;
  onChoose: (choice: { variant: PlanVariant; title: string } | null) => void;
  days: number;
  onDays: (days: number) => void;
}) {
  const t = useTranslations('esim.giftCards');
  const [text, setText] = useState('');
  const [query, setQuery] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setQuery(text), 350);
    return () => clearTimeout(timer);
  }, [text]);
  const plans = useEsimGiftPlans(query);

  if (chosen) {
    const perDay = chosen.variant.perDay;
    return (
      <View className="gap-2 rounded-lg bg-background p-3">
        <Text variant="caption" className="text-muted">
          {chosen.title}
        </Text>
        <Text variant="subheading">{chosen.variant.name}</Text>
        {perDay ? (
          <>
            <Text variant="caption">{t('perDay', { price: perDay.pricePerDay.formatted })}</Text>
            <View className="flex-row items-center justify-between">
              <Text>{t('days')}</Text>
              <Stepper value={days} onChange={onDays} min={perDay.minDays} max={perDay.maxDays} />
            </View>
            <Text variant="caption" className="text-muted">
              {t('daysRange', { min: perDay.minDays, max: perDay.maxDays })}
            </Text>
          </>
        ) : (
          <Text variant="subheading">{t('youPay', { price: chosen.variant.price.formatted })}</Text>
        )}
        <Button label={t('changePlan')} variant="outline" onPress={() => onChoose(null)} />
      </View>
    );
  }

  const products = plans.data?.products ?? [];
  return (
    <View className="gap-2">
      <TextField
        label={t('searchPlan')}
        value={text}
        onChangeText={setText}
        on="surface"
        autoCorrect={false}
      />
      {plans.isFetching ? <Text variant="caption">{t('searching')}</Text> : null}
      {giftPlanSearchable(query) && plans.isSuccess && products.length === 0 ? (
        <Text variant="caption" className="text-muted">
          {t('noPlans')}
        </Text>
      ) : null}
      {products.map((product) => (
        <View key={product.productId} className="gap-1">
          <Text variant="label" className="text-muted">
            {product.title}
          </Text>
          {product.variants.map((variant) => (
            <Pressable
              key={variant.variantId}
              accessibilityRole="button"
              onPress={() => onChoose({ variant, title: product.title })}
              className="flex-row items-center gap-2 rounded-lg bg-background px-3 py-2 active:opacity-80">
              <Text className="flex-1" numberOfLines={2}>
                {variant.name}
              </Text>
              <Text variant="caption" className="text-primary">
                {variant.perDay
                  ? t('perDay', { price: variant.perDay.pricePerDay.formatted })
                  : variant.price.formatted}
              </Text>
            </Pressable>
          ))}
        </View>
      ))}
    </View>
  );
}

function MinePanel({ data }: { data: EsimGiftCards }) {
  const t = useTranslations('esim.giftCards');
  return (
    <View className="gap-4">
      <View className="gap-3">
        <Text variant="subheading">{t('bought')}</Text>
        {data.bought.length === 0 ? (
          <Text variant="caption" className="text-muted">
            {t('noneBought')}
          </Text>
        ) : (
          data.bought.map((card) => <GiftCardRow key={card.id} card={card} mine />)
        )}
      </View>
      {data.redeemed.length > 0 ? (
        <View className="gap-3">
          <Text variant="subheading">{t('redeemedTitle')}</Text>
          {data.redeemed.map((card) => (
            <GiftCardRow key={card.id} card={card} mine={false} />
          ))}
        </View>
      ) : null}
    </View>
  );
}

function GiftCardRow({ card, mine }: { card: EsimGiftCard; mine: boolean }) {
  const t = useTranslations('esim.giftCards');
  const format = useFormatter();
  const toast = useToast();
  const reveal = useRevealEsimGiftCard();
  const cancel = useCancelEsimGiftCard();
  const [shown, setShown] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const date = (value: string) => format.dateTime(new Date(value), { dateStyle: 'medium' });
  const status = {
    active: t('statusActive'),
    redeeming: t('statusRedeeming'),
    redeemed: t('statusRedeemed'),
    cancelled: t('statusCancelled'),
    expired: t('statusExpired'),
  }[card.status];

  const onCode = () => {
    if (shown) {
      void setStringAsync(shown).then(() => toast.show({ message: t('copied') }));
      return;
    }
    reveal.mutate(card.id, {
      onSuccess: (result) => setShown(result.code),
      onError: () => toast.show({ message: t('failed') }),
    });
  };

  return (
    <View className="gap-2 rounded-xl bg-surface p-4">
      <View className="flex-row items-start gap-3">
        <Icon name="tag" size={24} />
        <View className="flex-1 gap-0.5">
          <Text variant="subheading" numberOfLines={2}>
            {card.title}
          </Text>
          <Text variant="caption" className="text-muted">
            {[kindLabel(t, card.kind), status].join(' · ')}
          </Text>
          <Text variant="caption" className="text-muted">
            {card.redeemedAt
              ? t('redeemedOn', { date: date(card.redeemedAt) })
              : t('validUntil', { date: date(card.expiresAt) })}
          </Text>
          {card.refund ? (
            <Text variant="caption" className="text-muted">
              {t('refunded', { amount: card.refund.formatted })}
            </Text>
          ) : null}
          {card.message ? <Text className="italic">“{card.message}”</Text> : null}
        </View>
      </View>
      {mine && card.status === 'active' ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={shown ? t('copy') : t('showCode')}
          onPress={onCode}
          disabled={reveal.isPending}
          className="flex-row items-center gap-2 rounded-lg bg-background px-3 py-2 active:opacity-80">
          <Text className="flex-1 font-mono" selectable={Boolean(shown)}>
            {shown ?? `••••-••••-••••-${card.last4}`}
          </Text>
          <Text variant="caption" className="text-primary">
            {shown ? t('copy') : t('showCode')}
          </Text>
        </Pressable>
      ) : null}
      {mine && card.canCancel ? (
        <Button label={t('cancel')} variant="outline" onPress={() => setAsking(true)} />
      ) : null}
      <Sheet
        visible={asking}
        title={t('cancelTitle')}
        onClose={() => setAsking(false)}
        footer={
          <View className="gap-3">
            <Button
              label={t('cancel')}
              variant="danger"
              loading={cancel.isPending}
              onPress={() =>
                cancel.mutate(card.id, {
                  onSuccess: () => {
                    setAsking(false);
                    toast.show({ message: t('cancelled') });
                  },
                  onError: () => {
                    setAsking(false);
                    toast.show({ message: t('failed') });
                  },
                })
              }
            />
            <Button label={t('keep')} variant="secondary" onPress={() => setAsking(false)} />
          </View>
        }>
        <Text>{t('cancelBody')}</Text>
      </Sheet>
    </View>
  );
}
