import { successResponse } from "@/lib/api/response";
import { withApi } from "@/lib/api/handler";
import { NotFoundError } from "@/lib/api/errors";
import { connectDB } from "@/lib/db";
import { ESIM_WRITE, auditEsim } from "@/lib/esim/admin/route";
import { revealGiftCode } from "@/lib/esim/gift-cards/service";

/** Shows a gift card's full code to an admin who can manage eSIM. Audited. */
export const POST = withApi<{ id: string }>(ESIM_WRITE, async ({ request, params, session }) => {
  await connectDB();
  const code = await revealGiftCode({ cardId: params.id, viewerId: session.user.id, asAdmin: true });
  if (!code) throw new NotFoundError("Gift card not found");
  await auditEsim(request, session, {
    resourceId: `esim:gift-card:${params.id}`,
    resourceName: "eSIM gift card",
    summary: "Showed a gift card's code",
  });
  return successResponse({ code });
});
