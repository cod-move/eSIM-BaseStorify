import { successResponse } from "@/lib/api/response";
import { withApi } from "@/lib/api/handler";
import { connectDB } from "@/lib/db";
import { giftCardsPage } from "@/lib/esim/gift-cards/shopper";

/** The shopper's gift cards (bought and redeemed) and what they may buy. */
export const GET = withApi({ auth: "user", rateLimit: { action: "esim:gift-cards", preset: "browse" } }, async ({ session }) => {
  await connectDB();
  return successResponse(await giftCardsPage(session.user.id));
});
