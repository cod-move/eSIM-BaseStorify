import * as z from "zod";
import { successResponse } from "@/lib/api/response";
import { withApi } from "@/lib/api/handler";
import { ValidationError } from "@/lib/api/errors";
import { validateBody } from "@/lib/api/validate";
import { connectDB } from "@/lib/db";
import { ESIM_WRITE, auditEsim } from "@/lib/esim/admin/route";
import { completeQrRequest, rejectQrRequest } from "@/lib/esim/numbers/requests";

const AnswerSchema = z.discriminatedUnion("action", [
  z
    .object({
      action: z.literal("complete"),
      card: z.string().trim().min(20).max(600).optional(),
      /** A blank card from the stock entered ahead, in place of a pasted line. */
      blankCardId: z.string().trim().max(40).optional(),
      note: z.string().trim().max(500).optional(),
    })
    .refine((body) => Boolean(body.card) !== Boolean(body.blankCardId), { message: "Give the new card's line or a blank card from stock" }),
  z.object({ action: z.literal("reject"), note: z.string().trim().min(1).max(500) }),
]);

/** A person answers a new-QR-code request: the new card the number moves to (ICCID LPA PIN1 PUK1 PIN2 PUK2 pasted, or a blank card picked from stock), or declined (the fee goes back on the number). */
export const POST = withApi<{ requestId: string }>(ESIM_WRITE, async ({ request, params, session }) => {
  const body = await validateBody(request, AnswerSchema);
  await connectDB();
  const adminId = session?.user?.id ?? "";
  const result = body.action === "complete" ? await completeQrRequest(adminId, params.requestId, body) : await rejectQrRequest(adminId, params.requestId, body.note);
  if (!result.ok) throw new ValidationError(result.message);
  await auditEsim(request, session, {
    resourceId: `esim:number-request:${params.requestId}`,
    resourceName: "Number new QR code request",
    summary: body.action === "complete" ? "Moved a number to a new eSIM card (ICCID, activation code, PIN/PUK)" : "Declined a new QR code request",
    before: result.before,
    after: result.after,
  });
  return successResponse({ ok: true });
});
