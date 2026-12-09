import { useSyncExternalStore } from 'react';

/**
 * Which eSIM payment method the shopper picked in checkout's list (APP-09).
 * The store's quote sends the eSIM methods as one "extension" method with an
 * option each; checkout shows a row per option, and the order is still placed
 * as "extension" — this remembers which row, for `payByRedirect`.
 */
export type ExtensionChoice = { code: string; native: boolean; kind?: 'crypto' | 'sheet' };

let chosen: ExtensionChoice | null = null;
const listeners = new Set<() => void>();

export function chooseExtension(choice: ExtensionChoice | null) {
  chosen = choice;
  for (const listener of listeners) listener();
}

export function chosenExtension(): ExtensionChoice | null {
  return chosen;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useChosenExtension(): ExtensionChoice | null {
  return useSyncExternalStore(subscribe, chosenExtension, chosenExtension);
}

/**
 * The currency the shopper chose to pay the eSIM method in (./pay-currency.tsx);
 * null for USD, or before checkout offered a choice.
 */
let payCurrency: string | null = null;
const currencyListeners = new Set<() => void>();

export function choosePayCurrency(code: string | null) {
  payCurrency = code && code !== 'USD' ? code : null;
  for (const listener of currencyListeners) listener();
}

export function chosenPayCurrency(): string | null {
  return payCurrency;
}

export function useChosenPayCurrency(): string | null {
  return useSyncExternalStore(
    (listener) => {
      currencyListeners.add(listener);
      return () => currencyListeners.delete(listener);
    },
    chosenPayCurrency,
    chosenPayCurrency
  );
}
