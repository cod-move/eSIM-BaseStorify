import * as z from "zod";
import { successResponse } from "@/lib/api/response";
import { withApi } from "@/lib/api/handler";
import { ValidationError } from "@/lib/api/errors";
import { validateBody } from "@/lib/api/validate";
import { connectDB } from "@/lib/db";
import { checkGiftCode } from "@/lib/esim/gift-cards/service";
import { GIFT_REFUSALS } from "@/lib/esim/gift-cards/shopper";

const CodeSchema = z.object({ code: z.string().trim().min(1).max(40) });

/** What a gift card code gives, before it is redeemed. Rate limited (codes are 16 random characters, not to be guessed). */
export const POST = withApi({ auth: "user", rateLimit: { action: "esim:gift-card:check", preset: "moderate" } }, async ({ request }) => {
  const { code } = await validateBody(request, CodeSchema);
  await connectDB();
  const result = await checkGiftCode(code);
  if (!result.ok) throw new ValidationError(GIFT_REFUSALS[result.reason]);
  return successResponse(result.card);
});
