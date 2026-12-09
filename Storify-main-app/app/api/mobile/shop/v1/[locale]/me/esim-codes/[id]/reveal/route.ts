import { revealMyCodeRoute } from "@/lib/esim/mobile/codes";
import { privateRoute } from "@/lib/api-next/routes";

/** One of the shopper's card codes in full; see lib/esim/mobile/codes.ts. */
export const POST = privateRoute(revealMyCodeRoute);
