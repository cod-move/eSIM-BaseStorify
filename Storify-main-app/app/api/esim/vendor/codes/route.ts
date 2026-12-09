import { connectDB, mongoose } from "@/lib/db";
import { successResponse } from "@/lib/api/response";
import { withApi } from "@/lib/api/handler";
import { NotFoundError } from "@/lib/api/errors";
import { validateBody } from "@/lib/api/validate";
import { assertVendorPermission } from "@/lib/access/rbac";
import { requireApprovedVendorByUserId } from "@/lib/access/vendor-guard";
import { VENDOR_PERMISSIONS } from "@/config/permissions.config";
import { getSettings } from "@/models/settings.model";
import type { CodeScope } from "@/lib/esim/admin/codes";
import { CodesActionSchema, readCodes, runCodeAction } from "@/lib/esim/codes/actions";

/**
 * A sub-merchant's own card codes (/vendor/esim/codes): the same actions as
 * Admin → eSIM → Card codes, held to the merchant's own products, pools,
 * codes and waiting units (lib/esim/admin/codes.ts `CodeScope`). Reading
 * needs the product view permission; every change, and showing a code,
 * needs product editing — the same bar as changing the product itself.
 */

async function merchantScope(userId: string): Promise<{ scope: CodeScope; storeName: string }> {
  await connectDB();
  const settings = await getSettings();
  if (!settings.multiVendorMode?.enabled) throw new NotFoundError("Vendor");
  const vendor = await requireApprovedVendorByUserId(userId, { allowPaymentRequiredSetup: true });
  return { scope: { kind: "vendor", vendor: new mongoose.Types.ObjectId(String(vendor._id)) }, storeName: String(vendor.storeName ?? "") };
}

export const GET = withApi(
  { auth: "user", rateLimit: { action: "esim:vendor:codes:read", preset: "lenient" } },
  async ({ request, session }) => {
    await assertVendorPermission(session.user, VENDOR_PERMISSIONS.VIEW_PRODUCTS, "You do not have permission to view products");
    const { scope } = await merchantScope(session.user.id);
    return successResponse(await readCodes(request, scope));
  },
);

export const POST = withApi(
  { auth: "user", rateLimit: { action: "esim:vendor:codes:write", preset: "moderate" } },
  async ({ request, session }) => {
    await assertVendorPermission(session.user, VENDOR_PERMISSIONS.EDIT_PRODUCTS, "You do not have permission to edit products");
    const body = await validateBody(request, CodesActionSchema);
    const { scope, storeName } = await merchantScope(session.user.id);
    return successResponse(await runCodeAction(body, scope, request, session, storeName));
  },
);
