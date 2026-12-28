import { EsimPasswordStatus } from "@/contracts/mobile/shop/v1/esim";
import { defineRoute } from "@/lib/api-core/registry";
import { hasOwnPassword } from "@/lib/esim/account/has-password";

/** GET /me/esim-password: whether the app's password form asks for the old one. */
export const passwordStatusRoute = defineRoute({
  id: "me.esimPassword.status",
  method: "GET",
  path: "/me/esim-password",
  auth: "user",
  cache: { kind: "private" },
  output: EsimPasswordStatus,
  handler: async ({ session }) => ({ hasPassword: await hasOwnPassword(session.user.id) }),
});
