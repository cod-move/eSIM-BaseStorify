import * as z from "zod";
import { successResponse } from "@/lib/api/response";
import { withApi } from "@/lib/api/handler";
import { NotFoundError, ValidationError } from "@/lib/api/errors";
import { validateBody } from "@/lib/api/validate";
import { connectDB } from "@/lib/db";
import { ESIM_WRITE, auditEsim } from "@/lib/esim/admin/route";
import { cancelGiftCard } from "@/lib/esim/gift-cards/service";

const ActionSchema = z.object({ action: z.literal("cancel") });

/** Cancels an unredeemed gift card: a shopper's is refunded to their balance, a number card's number goes back on sale. */
export const POST = withApi<{ id: string }>(ESIM_WRITE, async ({ request, params, session }) => {
  await validateBody(request, ActionSchema);
  await connectDB();
  const result = await cancelGiftCard({ cardId: params.id, actorId: session.user.id, asAdmin: true });
  if (!result.ok) {
    if (result.reason === "not_found") throw new NotFoundError("Gift card not found");
    throw new ValidationError("This gift card is no longer active.");
  }
  await auditEsim(request, session, {
    resourceId: `esim:gift-card:${params.id}`,
    resourceName: "eSIM gift card",
    summary: "Cancelled a gift card",
    after: { refund: result.refund },
  });
  return successResponse({ refund: result.refund });
});
