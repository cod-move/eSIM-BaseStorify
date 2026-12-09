import { setRequestLocale } from "next-intl/server";
import { esimPageAccess } from "@/lib/esim/admin/page-access";
import { listCodePools, listWaitingCodeUnits } from "@/lib/esim/admin/codes";
import { EsimCodesAdmin } from "@/components/esim/admin/codes-admin";

/** Admin → eSIM → Card codes: products delivered as codes, their stock and units waiting for one. */
export default async function AdminEsimCodesPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const { canManage } = await esimPageAccess(locale);
  const [pools, waiting] = await Promise.all([listCodePools(), listWaitingCodeUnits()]);
  return <EsimCodesAdmin pools={pools} waiting={waiting} canManage={canManage} />;
}
