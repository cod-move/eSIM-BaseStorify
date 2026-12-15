import { successResponse } from "@/lib/api/response";
import { withApi } from "@/lib/api/handler";
import { validateBody } from "@/lib/api/validate";
import { GiftCardSettingsSchema, saveGiftCardSettings } from "@/lib/esim/admin/gift-cards";
import { ensureGiftCardProduct } from "@/lib/esim/gift-cards/product";
import { ESIM_WRITE, auditEsim } from "@/lib/esim/admin/route";

/** Save the gift card settings (on sale to shoppers, kinds, expiry, balance amounts). */
export const POST = withApi(ESIM_WRITE, async ({ request, session }) => {
  const body = await validateBody(request, GiftCardSettingsSchema);
  const { before, after } = await saveGiftCardSettings(body);
  if (after.enabled) await ensureGiftCardProduct().catch((error) => console.error("[esim] gift card product could not be created:", error));
  await auditEsim(request, session, {
    resourceId: "esim:gift-cards",
    resourceName: "eSIM gift cards",
    summary: "Changed the gift card settings",
    before: { ...before },
    after: { ...after },
  });
  return successResponse(after);
});
