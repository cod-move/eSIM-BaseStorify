import { successResponse } from "@/lib/api/response";
import { withApi } from "@/lib/api/handler";
import { connectDB } from "@/lib/db";
import { giftDestinationPlans, searchGiftPlans } from "@/lib/esim/gift-cards/plans";

/** eSIM plans a gift card can hold, by the words of their name ("Japan", "Europe"). */
export const GET = withApi({ auth: "user", rateLimit: { action: "esim:gift-card:plans", preset: "browse" } }, async ({ request }) => {
  const params = new URL(request.url).searchParams;
  const query = params.get("q")?.slice(0, 60) ?? "";
  const locale = params.get("locale")?.slice(0, 20) ?? "en";
  await connectDB();
  // One destination's plans, for the dialog; the words search stays for app versions that still send it.
  const slug = params.get("slug")?.slice(0, 120);
  if (slug) {
    const product = await giftDestinationPlans(slug, locale);
    return successResponse({ products: product ? [product] : [] });
  }
  return successResponse({ products: await searchGiftPlans(query, { locale }) });
});
