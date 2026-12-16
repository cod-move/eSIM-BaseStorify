import { successResponse } from "@/lib/api/response";
import { withApi } from "@/lib/api/handler";
import { connectDB } from "@/lib/db";
import { ESIM_READ } from "@/lib/esim/admin/route";
import { searchGiftPlans } from "@/lib/esim/gift-cards/plans";

/** eSIM plans a gift card can hold, for the admin's "make gift cards" form. */
export const GET = withApi(ESIM_READ, async ({ request }) => {
  const params = new URL(request.url).searchParams;
  const query = params.get("q")?.slice(0, 60) ?? "";
  const locale = params.get("locale")?.slice(0, 20) ?? "en";
  await connectDB();
  return successResponse({ products: await searchGiftPlans(query, { limit: 20, locale }) });
});
