import { redeemGiftCardRoute } from "@/lib/esim/mobile/gift-cards";
import { privateRoute } from "@/lib/api-next/routes";

/** Redeems a gift card; see lib/esim/mobile/gift-cards.ts. */
export const POST = privateRoute(redeemGiftCardRoute);
