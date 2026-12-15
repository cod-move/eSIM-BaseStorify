import { revealGiftCardRoute } from "@/lib/esim/mobile/gift-cards";
import { privateRoute } from "@/lib/api-next/routes";

/** A bought gift card's full code; see lib/esim/mobile/gift-cards.ts. */
export const POST = privateRoute(revealGiftCardRoute);
