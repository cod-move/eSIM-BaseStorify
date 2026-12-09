import { successResponse } from "@/lib/api/response";
import { withApi } from "@/lib/api/handler";
import { validateBody } from "@/lib/api/validate";
import { ESIM_READ, ESIM_WRITE } from "@/lib/esim/admin/route";
import { ADMIN_SCOPE } from "@/lib/esim/admin/codes";
import { CodesActionSchema, readCodes, runCodeAction } from "@/lib/esim/codes/actions";

/** Card codes (lib/esim/codes): `?products=<text>` finds the platform's products to set up; `?pool=<id>` lists its codes (any pool, merchants' included). */
export const GET = withApi(ESIM_READ, async ({ request }) => successResponse(await readCodes(request, ADMIN_SCOPE)));

/** Set up a product as codes, change or remove it, import / void / show codes, give up on a unit waiting for one. Every change is audited; so is every code shown. */
export const POST = withApi(ESIM_WRITE, async ({ request, session }) => {
  const body = await validateBody(request, CodesActionSchema);
  return successResponse(await runCodeAction(body, ADMIN_SCOPE, request, session));
});
