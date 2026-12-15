import * as z from "zod";
import { successResponse } from "@/lib/api/response";
import { withApi } from "@/lib/api/handler";
import { ValidationError } from "@/lib/api/errors";
import { validateBody } from "@/lib/api/validate";
import { connectDB } from "@/lib/db";
import { ESIM_WRITE, auditEsim } from "@/lib/esim/admin/route";
import { createPlatformGiftCards, GiftCardError } from "@/lib/esim/gift-cards/service";
import { ensureGiftCardProduct } from "@/lib/esim/gift-cards/product";
import { GIFT_BATCH_MAX, GIFT_CARD_KINDS, GIFT_MESSAGE_MAX } from "@/lib/esim/gift-cards/rules";

const CreateSchema = z.object({
  kind: z.enum(GIFT_CARD_KINDS),
  amountMinor: z.number().int().min(1).max(10_000_000).optional(),
  variantId: z
    .string()
    .regex(/^[a-f0-9]{24}$/i)
    .optional(),
  days: z.number().int().min(1).max(3650).nullable().optional(),
  count: z.number().int().min(1).max(GIFT_BATCH_MAX),
  /** YYYY-MM-DD: the card works until the end of that day (UTC). */
  expiresOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  message: z.string().max(GIFT_MESSAGE_MAX).nullable().optional(),
  note: z.string().max(200).nullable().optional(),
});

/** Makes free gift cards (balance, a plan or random ordinary numbers); answers their codes once. */
export const POST = withApi(ESIM_WRITE, async ({ request, session }) => {
  const body = await validateBody(request, CreateSchema);
  await connectDB();
  // Shoppers buy cards as a hidden store product: an admin's visit makes sure it exists.
  await ensureGiftCardProduct().catch((error) => console.error("[esim] gift card product could not be created:", error));
  const expiresAt = new Date(`${body.expiresOn}T23:59:59.999Z`);
  let cards: Array<{ id: string; code: string }>;
  try {
    cards = await createPlatformGiftCards({ ...body, expiresAt, adminId: session.user.id });
  } catch (error) {
    if (error instanceof GiftCardError) throw new ValidationError(error.message);
    throw error;
  }
  await auditEsim(request, session, {
    resourceId: "esim:gift-cards",
    resourceName: "eSIM gift cards",
    summary: `Made ${cards.length} ${body.kind} gift card(s)`,
    after: {
      kind: body.kind,
      count: cards.length,
      amountMinor: body.amountMinor ?? null,
      variantId: body.variantId ?? null,
      days: body.days ?? null,
      expiresOn: body.expiresOn,
      note: body.note ?? null,
      cards: cards.map((card) => card.id),
    },
  });
  return successResponse({ cards });
});
