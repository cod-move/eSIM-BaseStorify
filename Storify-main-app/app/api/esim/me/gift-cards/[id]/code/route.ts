import { successResponse } from "@/lib/api/response";
import { withApi } from "@/lib/api/handler";
import { NotFoundError } from "@/lib/api/errors";
import { connectDB } from "@/lib/db";
import { revealGiftCode } from "@/lib/esim/gift-cards/service";

/** The full code of a gift card the shopper bought. */
export const GET = withApi<{ id: string }>({ auth: "user", rateLimit: { action: "esim:gift-card:code", preset: "moderate" } }, async ({ params, session }) => {
  await connectDB();
  const code = await revealGiftCode({ cardId: params.id, viewerId: session.user.id, asAdmin: false });
  if (!code) throw new NotFoundError("Gift card not found");
  return successResponse({ code });
});
