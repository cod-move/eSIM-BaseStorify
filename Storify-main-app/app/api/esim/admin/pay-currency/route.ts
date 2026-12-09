import { successResponse } from "@/lib/api/response";
import { withApi } from "@/lib/api/handler";
import { validateBody } from "@/lib/api/validate";
import { PayCurrencySettingsSchema, savePayCurrencySettings } from "@/lib/esim/payments/pay-currency-service";
import { ESIM_WRITE, auditEsim } from "@/lib/esim/admin/route";

/** Save the payment currencies: which are offered, the default and the markup. */
export const POST = withApi(ESIM_WRITE, async ({ request, session }) => {
  const body = await validateBody(request, PayCurrencySettingsSchema);
  const { before, after } = await savePayCurrencySettings(body);
  await auditEsim(request, session, {
    resourceId: "esim:pay-currency",
    resourceName: "eSIM payment currencies",
    summary: "Changed the payment currencies",
    before: { ...before },
    after: { ...after },
  });
  return successResponse(after);
});
