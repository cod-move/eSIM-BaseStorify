import { cancelGiftCardRoute } from "@/lib/esim/mobile/gift-cards";
import { privateRoute } from "@/lib/api-next/routes";

/** Cancels a bought gift card; see lib/esim/mobile/gift-cards.ts. */
export const POST = privateRoute(cancelGiftCardRoute);
