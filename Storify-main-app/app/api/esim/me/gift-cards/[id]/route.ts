import * as z from "zod";
import { successResponse } from "@/lib/api/response";
import { withApi } from "@/lib/api/handler";
import { NotFoundError, ValidationError } from "@/lib/api/errors";
import { validateBody } from "@/lib/api/validate";
import { connectDB } from "@/lib/db";
import { cancelGiftCard } from "@/lib/esim/gift-cards/service";

const ActionSchema = z.object({ action: z.literal("cancel") });

/** Cancels one of the shopper's own unredeemed gift cards; what they paid goes back to their balance. */
export const POST = withApi<{ id: string }>(
  { auth: "user", rateLimit: { action: "esim:gift-card:cancel", preset: "moderate" } },
  async ({ request, params, session }) => {
    await validateBody(request, ActionSchema);
    await connectDB();
    const result = await cancelGiftCard({ cardId: params.id, actorId: session.user.id, asAdmin: false });
    if (!result.ok) {
      if (result.reason === "not_found") throw new NotFoundError("Gift card not found");
      throw new ValidationError("This gift card can no longer be cancelled: it was redeemed, cancelled or has expired.");
    }
    return successResponse({ refund: result.refund });
  },
);
