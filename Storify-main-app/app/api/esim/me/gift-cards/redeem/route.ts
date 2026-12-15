import * as z from "zod";
import { successResponse } from "@/lib/api/response";
import { withApi } from "@/lib/api/handler";
import { ValidationError } from "@/lib/api/errors";
import { validateBody } from "@/lib/api/validate";
import { createAuditContext } from "@/lib/audit";
import { connectDB } from "@/lib/db";
import { esimFulfilOrder, esimQueueOrder } from "@/lib/esim/fulfillment";
import { runAfterResponse } from "@/lib/esim/admin/route";
import { redeemGiftCard } from "@/lib/esim/gift-cards/service";
import { GIFT_REFUSALS } from "@/lib/esim/gift-cards/shopper";

const CodeSchema = z.object({ code: z.string().trim().min(1).max(40) });

/**
 * Redeems a gift card for the signed-in shopper: balance at once; a plan or
 * a number as an order at no charge, issued after the response like any paid order.
 */
export const POST = withApi({ auth: "user", rateLimit: { action: "esim:gift-card:redeem", preset: "moderate" } }, async ({ request, session }) => {
  const { code } = await validateBody(request, CodeSchema);
  await connectDB();
  const result = await redeemGiftCard({ code, userId: session.user.id, audit: createAuditContext(request, session) });
  if (!result.ok) throw new ValidationError(result.detail ?? GIFT_REFUSALS[result.reason]);
  if (result.orderId) {
    const orderId = result.orderId;
    await runAfterResponse(async () => {
      await esimQueueOrder(orderId);
      await esimFulfilOrder(orderId).then(
        () => undefined,
        (error) => console.error("Gift card order fulfilment failed:", error),
      );
    });
  }
  return successResponse(result);
});
