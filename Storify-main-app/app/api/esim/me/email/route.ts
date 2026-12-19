import * as z from "zod";
import { ValidationError } from "@/lib/api/errors";
import { withApi } from "@/lib/api/handler";
import { successResponse } from "@/lib/api/response";
import { validateBody } from "@/lib/api/validate";
import { createAuditContext } from "@/lib/audit";
import { confirmEmailChange } from "@/lib/esim/account/email-change";

const Body = z.object({ code: z.string().trim().max(10), locale: z.string().max(10).optional() });

/**
 * POST /api/esim/me/email: the code from the new address moves the signed-in
 * shopper's account to it; every other device is signed out and the old
 * address is told (lib/esim/account/email-change.ts). A refusal answers 400
 * with its code as the message.
 */
export const POST = withApi(
  { auth: "user", demo: "block-mutations", rateLimit: { action: "esim:email-change:confirm", preset: "moderate" } },
  async ({ request, session }) => {
    const body = await validateBody(request, Body);
    const result = await confirmEmailChange({
      userId: session.user.id,
      code: body.code,
      sessionId: session.session.id,
      locale: body.locale,
      auditContext: createAuditContext(request, session),
    });
    if (!result.ok) throw new ValidationError(result.reason);
    return successResponse({ email: result.email });
  },
);
