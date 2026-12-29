import { esimCashbackRoute } from "@/lib/esim/mobile/account";
import { privateRoute } from "@/lib/api-next/routes";

/** The cashback offered for paying with the balance; see lib/esim/mobile/account.ts. */
export const GET = privateRoute(esimCashbackRoute);
