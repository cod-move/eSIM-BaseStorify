import { confirmEmailChangeRoute } from "@/lib/esim/mobile/email-change";
import { privateRoute } from "@/lib/api-next/routes";

/** Moves the account to the new sign-in email; see lib/esim/mobile/email-change.ts. */
export const POST = privateRoute(confirmEmailChangeRoute);
