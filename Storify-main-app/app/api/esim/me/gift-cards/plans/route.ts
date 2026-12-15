import { successResponse } from "@/lib/api/response";
import { withApi } from "@/lib/api/handler";
import { connectDB } from "@/lib/db";
import { searchGiftPlans } from "@/lib/esim/gift-cards/plans";

/** eSIM plans a gift card can hold, by the words of their name ("Japan", "Europe"). */
export const GET = withApi({ auth: "user", rateLimit: { action: "esim:gift-card:plans", preset: "browse" } }, async ({ request }) => {
  const query = new URL(request.url).searchParams.get("q")?.slice(0, 60) ?? "";
  await connectDB();
  return successResponse({ products: await searchGiftPlans(query) });
});
