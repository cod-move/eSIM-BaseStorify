import { passwordStatusRoute } from "@/lib/esim/mobile/password-status";
import { privateRoute } from "@/lib/api-next/routes";

/** Whether the account has a password; see lib/esim/mobile/password-status.ts. */
export const GET = privateRoute(passwordStatusRoute);
