import * as z from "zod";
import { successResponse } from "@/lib/api/response";
import { withApi } from "@/lib/api/handler";
import { validateBody } from "@/lib/api/validate";
import { connectDB } from "@/lib/db";
import { ESIM_READ, ESIM_WRITE, auditEsim } from "@/lib/esim/admin/route";
import { MAX_IMPORT_LINES } from "@/lib/esim/numbers/import";
import { deleteBlankCards, importBlankCards, listBlankCards } from "@/lib/esim/numbers/blank-cards";

/** Blank cards in stock for new QR code requests: the list, searched by ICCID digits (Admin → eSIM → Numbers). */
export const GET = withApi(ESIM_READ, async ({ request }) => {
  const url = new URL(request.url);
  const status = url.searchParams.get("status");
  await connectDB();
  const list = await listBlankCards({
    status: status === "used" || status === "all" ? status : "available",
    search: url.searchParams.get("search") ?? undefined,
    limit: Number(url.searchParams.get("limit")) || 50,
  });
  return successResponse(list);
});

const BlankCardsSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("import"),
    text: z.string().min(1).max(MAX_IMPORT_LINES * 300),
    batch: z.string().trim().max(80).optional(),
    dryRun: z.boolean().default(false),
  }),
  z.object({ action: z.literal("delete"), ids: z.array(z.string().max(40)).min(1).max(500) }),
]);

/** Enter blank cards ahead of time (ICCID LPA PIN1 PUK1 PIN2 PUK2, one a line), or remove ones still in stock. */
export const POST = withApi(ESIM_WRITE, async ({ request, session }) => {
  const body = await validateBody(request, BlankCardsSchema);
  await connectDB();
  if (body.action === "import") {
    const report = await importBlankCards(body.text, { batch: body.batch, dryRun: body.dryRun });
    if (!body.dryRun && report.imported) {
      await auditEsim(request, session, {
        resourceId: "esim:blank-cards",
        resourceName: "Blank eSIM cards",
        summary: `Entered ${report.imported} blank cards${body.batch ? ` (batch ${body.batch})` : ""}`,
        after: { imported: report.imported, existing: report.existing, problems: report.problems.length, batch: body.batch ?? null },
      });
    }
    return successResponse(report);
  }
  const deleted = await deleteBlankCards(body.ids);
  if (deleted) {
    await auditEsim(request, session, {
      resourceId: "esim:blank-cards",
      resourceName: "Blank eSIM cards",
      summary: `Removed ${deleted} blank cards from stock`,
      before: { ids: body.ids },
    });
  }
  return successResponse({ deleted });
});
