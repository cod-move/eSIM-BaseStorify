import "server-only";

import { hiddenProduct } from "@/lib/esim/catalog/hidden-product";

/**
 * The store product a shopper's gift card is sold as, "Gift card": hidden
 * from the storefront, priced per line from what the card gives
 * (lib/esim/gift-cards/line.ts). Checked out on its own, like a top-up
 * (lib/esim/wallet/park.ts). See lib/esim/catalog/hidden-product.ts.
 */

export const GIFT_CARD_PRODUCT_TYPE = "esim-gift-card";

const giftCardProduct = hiddenProduct({
  productType: GIFT_CARD_PRODUCT_TYPE,
  settingsKey: "giftCardProductId",
  name: "Gift card",
  handle: "gift-card",
  shortDescription: "A gift card for balance, an eSIM plan or a phone number.",
  description: "<p>A gift card code. Whoever redeems it gets the balance, the eSIM or the phone number it holds.</p>",
  sku: "GIFT-CARD",
  optionName: "Gift card",
  variantName: "Gift card",
  chargeTax: false,
});

export const findGiftCardProduct = giftCardProduct.find;
export const isGiftCardVariant = giftCardProduct.isVariant;
/** Creates the gift card product if there is none (the catalogue publish and the admin's Gift cards page call it). */
export const ensureGiftCardProduct = giftCardProduct.ensure;
