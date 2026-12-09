import { myCodesRoute } from "@/lib/esim/mobile/codes";
import { privateRoute } from "@/lib/api-next/routes";

/** The shopper's card codes; see lib/esim/mobile/codes.ts. */
export const GET = privateRoute(myCodesRoute);
