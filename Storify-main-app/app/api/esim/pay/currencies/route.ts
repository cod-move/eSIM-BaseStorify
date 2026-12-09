import { successResponse } from "@/lib/api/response";
import { withApi } from "@/lib/api/handler";
import { payCurrencyOffer } from "@/lib/esim/payments/pay-currency-service";

/**
 * The currencies a shopper can pay in besides USD, each with what one dollar
 * comes to (markup included) and the eSIM methods that take it; null when
 * none is switched on. For the checkout's currency switch.
 */
export const GET = withApi({ auth: "optional", rateLimit: { action: "esim:pay:read", preset: "lenient" } }, async () => successResponse(await payCurrencyOffer()));
