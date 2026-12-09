import { getTranslations, setRequestLocale } from "next-intl/server";
import { mongoose } from "@/lib/db";
import { VENDOR_PERMISSIONS } from "@/config/permissions.config";
import { requireVendorAreaAccess } from "@/lib/access/vendor-area-guard";
import { listCodePools, listWaitingCodeUnits, type CodeScope } from "@/lib/esim/admin/codes";
import { EsimCodesAdmin } from "@/components/esim/admin/codes-admin";

/**
 * A sub-merchant's Card codes (卡密): its own products delivered as codes,
 * their stock and its units waiting for one — the admin page held to this
 * merchant (lib/esim/admin/codes.ts `CodeScope`, app/api/esim/vendor/codes).
 */
export default async function VendorEsimCodesPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const access = await requireVendorAreaAccess({ locale, required: [VENDOR_PERMISSIONS.VIEW_PRODUCTS] });
  const t = await getTranslations({ locale });
  const scope: CodeScope = { kind: "vendor", vendor: new mongoose.Types.ObjectId(String(access.vendor._id)) };
  const canManage =
    access.vendorPermissions.includes(VENDOR_PERMISSIONS.EDIT_PRODUCTS) || access.vendorPermissions.includes(VENDOR_PERMISSIONS.MANAGE_PRODUCTS);
  const [pools, waiting] = await Promise.all([listCodePools(scope), listWaitingCodeUnits(scope)]);
  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold tracking-tight">{t.has("admin.sidebar.esimCodes") ? t("admin.sidebar.esimCodes") : "Card codes"}</h1>
      <EsimCodesAdmin area="vendor" pools={pools} waiting={waiting} canManage={canManage} />
    </div>
  );
}
