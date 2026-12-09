import { successResponse } from "@/lib/api/response";
import { withApi } from "@/lib/api/handler";
import { NotFoundError } from "@/lib/api/errors";
import { connectDB } from "@/lib/db";
import { revealShopperCode } from "@/lib/esim/codes/shopper";

/** Shows one of the shopper's card codes in full (counted on the code). */
export const POST = withApi<{ id: string }>(
  { auth: "user", rateLimit: { action: "esim:code-reveal", preset: "moderate" } },
  async ({ params, session }) => {
    await connectDB();
    const code = await revealShopperCode(session.user.id, params.id);
    if (code === null) throw new NotFoundError("Code not found");
    return successResponse({ code });
  },
);
