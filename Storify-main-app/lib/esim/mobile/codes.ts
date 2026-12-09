import { EsimCodeList, EsimCodeRevealed, EsimCodeRevealInput } from "@/contracts/mobile/shop/v1/esim";
import { MobileApiError } from "@/lib/api-core/errors";
import { defineRoute } from "@/lib/api-core/registry";
import { connectDB } from "@/lib/db";
import { listShopperCodes, revealShopperCode } from "@/lib/esim/codes/shopper";

/** GET /me/esim-codes: the shopper's card codes (lib/esim/codes), newest first, without the codes themselves. */
export const myCodesRoute = defineRoute({
  id: "me.esim-codes.list",
  method: "GET",
  path: "/me/esim-codes",
  auth: "user",
  cache: { kind: "private" },
  output: EsimCodeList,
  handler: async ({ session }) => {
    await connectDB();
    return { items: await listShopperCodes(session.user.id) };
  },
});

/** POST /me/esim-codes/{id}/reveal: one of the shopper's codes in full; each showing is counted on the code. */
export const revealMyCodeRoute = defineRoute({
  id: "me.esim-codes.reveal",
  method: "POST",
  path: "/me/esim-codes/{id}/reveal",
  auth: "user",
  cache: { kind: "private" },
  input: EsimCodeRevealInput,
  output: EsimCodeRevealed,
  rateLimit: { bucket: "esim:code-reveal", preset: "moderate" },
  // Showing a code changes only its view count.
  demo: "allow",
  handler: async ({ session, params }) => {
    await connectDB();
    const code = await revealShopperCode(session.user.id, params.id);
    if (code === null) throw new MobileApiError(404, "NOT_FOUND", "Code not found.");
    return { code };
  },
});
