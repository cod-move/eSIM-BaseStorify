import { giftCardPlansRoute } from "@/lib/esim/mobile/gift-cards";
import { privateRoute } from "@/lib/api-next/routes";

/** Plans a gift card can hold; see lib/esim/mobile/gift-cards.ts. */
export const GET = privateRoute(giftCardPlansRoute);
