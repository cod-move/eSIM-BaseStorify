import { EsimEmailCodeRequest, EsimEmailCodeResult, EsimEmailConfirmRequest, EsimEmailConfirmResult } from "@/contracts/mobile/shop/v1/esim";
import { MobileApiError } from "@/lib/api-core/errors";
import { defineRoute } from "@/lib/api-core/registry";
import { shopAppAuditContext } from "@/lib/api-core/shop/audit-context";
import { confirmEmailChange, sendEmailChangeCode } from "@/lib/esim/account/email-change";
import { EMAIL_CHANGE_MESSAGES, type EmailChangeRefusal } from "@/lib/esim/account/email-change-rules";

/**
 * The shopper app's sign-in email change: the website's own two steps
 * (lib/esim/account/email-change.ts). A refusal is a 400 whose `reason` the
 * app shows in its own words.
 */

function refusal(reason: EmailChangeRefusal) {
  return new MobileApiError(400, "VALIDATION_ERROR", EMAIL_CHANGE_MESSAGES[reason], { reason });
}

/** POST /me/esim-email/code */
export const sendEmailChangeCodeRoute = defineRoute({
  id: "me.esimEmail.code",
  method: "POST",
  path: "/me/esim-email/code",
  auth: "user",
  cache: { kind: "private" },
  input: EsimEmailCodeRequest,
  output: EsimEmailCodeResult,
  rateLimit: { bucket: "esim:email-change:code", preset: "strict" },
  demo: "block-mutations",
  handler: async ({ session, input, locale }) => {
    const result = await sendEmailChangeCode({ userId: session.user.id, email: input.email, locale });
    if (!result.ok) throw refusal(result.reason);
    return { email: result.email, resendAfterSeconds: result.resendAfterSeconds };
  },
});

/** POST /me/esim-email */
export const confirmEmailChangeRoute = defineRoute({
  id: "me.esimEmail.confirm",
  method: "POST",
  path: "/me/esim-email",
  auth: "user",
  cache: { kind: "private" },
  input: EsimEmailConfirmRequest,
  output: EsimEmailConfirmResult,
  rateLimit: { bucket: "esim:email-change:confirm", preset: "moderate" },
  demo: "block-mutations",
  handler: async ({ session, input, client, requestId, locale }) => {
    const result = await confirmEmailChange({
      userId: session.user.id,
      code: input.code,
      sessionId: session.sessionId,
      locale,
      auditContext: shopAppAuditContext({ session, client, requestId, locale, method: "POST", path: "/me/esim-email" }),
    });
    if (!result.ok) throw refusal(result.reason);
    return { email: result.email };
  },
});
