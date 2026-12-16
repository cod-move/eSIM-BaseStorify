import { successResponse } from "@/lib/api/response";
import { withApi } from "@/lib/api/handler";
import { ESIM_READ } from "@/lib/esim/admin/route";
import { giftDestinations } from "@/lib/esim/gift-cards/plans";

/** Every destination, named in the admin's language, for the "make gift cards" form's plan dialog. */
export const GET = withApi(ESIM_READ, async ({ request }) => {
  const locale = new URL(request.url).searchParams.get("locale")?.slice(0, 20) ?? "en";
  return successResponse({ destinations: await giftDestinations(locale) });
});
