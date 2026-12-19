import * as z from "zod";
import { ValidationError } from "@/lib/api/errors";
import { withApi } from "@/lib/api/handler";
import { successResponse } from "@/lib/api/response";
import { validateBody } from "@/lib/api/validate";
import { sendEmailChangeCode } from "@/lib/esim/account/email-change";

const Body = z.object({ email: z.string().max(254), locale: z.string().max(10).optional() });

/**
 * POST /api/esim/me/email/code: mails a code to the address the signed-in
 * shopper wants to sign in with instead (lib/esim/account/email-change.ts).
 * A refusal answers 400 with its code as the message (`EMAIL_TAKEN`, …): the
 * page shows its own words for it.
 */
export const POST = withApi(
  { auth: "user", demo: "block-mutations", rateLimit: { action: "esim:email-change:code", preset: "strict" } },
  async ({ request, session }) => {
    const body = await validateBody(request, Body);
    const result = await sendEmailChangeCode({ userId: session.user.id, email: body.email, locale: body.locale });
    if (!result.ok) throw new ValidationError(result.reason);
    return successResponse({ email: result.email, resendAfterSeconds: result.resendAfterSeconds });
  },
);
