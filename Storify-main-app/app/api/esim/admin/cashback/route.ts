import { successResponse } from "@/lib/api/response";
import { withApi } from "@/lib/api/handler";
import { validateBody } from "@/lib/api/validate";
import { CashbackSettingsSchema, saveCashbackSettings } from "@/lib/esim/admin/cashback";
import { ESIM_WRITE, auditEsim } from "@/lib/esim/admin/route";

/** Save the balance cashback settings (on/off, percentage). */
export const POST = withApi(ESIM_WRITE, async ({ request, session }) => {
  const body = await validateBody(request, CashbackSettingsSchema);
  const { before, after } = await saveCashbackSettings(body);
  await auditEsim(request, session, {
    resourceId: "esim:cashback",
    resourceName: "eSIM balance cashback",
    summary: "Changed the balance cashback settings",
    before: { ...before },
    after: { ...after },
  });
  return successResponse(after);
});
