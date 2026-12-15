import { myGiftCardsRoute } from "@/lib/esim/mobile/gift-cards";
import { privateRoute } from "@/lib/api-next/routes";

/** The shopper's gift cards; see lib/esim/mobile/gift-cards.ts. */
export const GET = privateRoute(myGiftCardsRoute);
