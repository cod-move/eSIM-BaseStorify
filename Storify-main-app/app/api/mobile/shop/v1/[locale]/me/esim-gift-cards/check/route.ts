import { checkGiftCardRoute } from "@/lib/esim/mobile/gift-cards";
import { privateRoute } from "@/lib/api-next/routes";

/** What a gift card code gives; see lib/esim/mobile/gift-cards.ts. */
export const POST = privateRoute(checkGiftCardRoute);
