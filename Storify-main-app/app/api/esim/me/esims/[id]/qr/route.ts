import { successResponse } from "@/lib/api/response";
import { withApi } from "@/lib/api/handler";
import { NotFoundError } from "@/lib/api/errors";
import { connectDB } from "@/lib/db";
import { esimInstallQr } from "@/lib/esim/account/install-qr";

/** The install QR code of one of the shopper's eSIMs, for the QR button on the "My eSIMs" list. */
export const GET = withApi<{ id: string }>(
  { auth: "user", rateLimit: { action: "esim:install-qr", preset: "browse" } },
  async ({ params, session }) => {
    await connectDB();
    const result = await esimInstallQr(session.user.id, params.id);
    if (!result) throw new NotFoundError("eSIM not found");
    return successResponse(result);
  },
);
