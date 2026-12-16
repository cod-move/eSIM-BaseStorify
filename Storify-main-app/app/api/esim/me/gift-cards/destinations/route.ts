import { successResponse } from "@/lib/api/response";
import { withApi } from "@/lib/api/handler";
import { giftDestinations } from "@/lib/esim/gift-cards/plans";

/** Every destination, named in the page's language, for the "choose a plan" dialog (from the cached catalogue). */
export const GET = withApi({ auth: "user", rateLimit: { action: "esim:gift-card:plans", preset: "browse" } }, async ({ request }) => {
  const locale = new URL(request.url).searchParams.get("locale")?.slice(0, 20) ?? "en";
  return successResponse({ destinations: await giftDestinations(locale) });
});
