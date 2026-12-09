import { esimPayCurrenciesRoute } from "@/lib/esim/mobile/pay";
import { privateRoute } from "@/lib/api-next/routes";

/** The other currencies the eSIM gateways can be paid in; see lib/esim/mobile/pay.ts. */
export const GET = privateRoute(esimPayCurrenciesRoute);
