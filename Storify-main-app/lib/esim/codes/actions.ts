import "server-only";

import * as z from "zod";
import type { NextRequest } from "next/server";
import { ValidationError } from "@/lib/api/errors";
import { auditEsim, runAfterResponse } from "@/lib/esim/admin/route";
import {
  CodeAdminError,
  createCodePool,
  deleteCodePool,
  giveUpWaitingUnit,
  importCodes,
  listCodes,
  revealCode,
  searchCodeProducts,
  updateCodePool,
  voidCodes,
  type CodeScope,
} from "@/lib/esim/admin/codes";
import { MAX_CODE_LENGTH, MAX_CODES_PER_IMPORT } from "@/lib/esim/codes/parse";

/**
 * What the two card-code routes share — Admin → eSIM → Card codes
 * (app/api/esim/admin/codes) and a merchant's own page
 * (app/api/esim/vendor/codes): the request shapes, and each action run in the
 * caller's scope (lib/esim/admin/codes.ts) with its audit row. A merchant's
 * rows say so in their summary.
 */

const id = z.string().max(40);
const instructions = z.string().max(2000);
const lowStockAt = z.number().int().min(0).max(100_000);

export const CodesActionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("create"), productId: id, variantId: id.nullable().optional(), instructions: instructions.optional(), lowStockAt: lowStockAt.optional() }),
  z.object({ action: z.literal("update"), id, active: z.boolean().optional(), instructions: instructions.optional(), lowStockAt: lowStockAt.optional() }),
  z.object({ action: z.literal("delete"), id }),
  z.object({
    action: z.literal("import"),
    id,
    text: z.string().min(1).max(MAX_CODES_PER_IMPORT * (MAX_CODE_LENGTH + 2)),
    batch: z.string().trim().max(80).optional(),
    dryRun: z.boolean().default(false),
  }),
  z.object({ action: z.literal("reveal"), id }),
  z.object({ action: z.literal("void"), ids: z.array(id).min(1).max(500), reason: z.string().trim().min(1).max(300) }),
  z.object({ action: z.literal("giveUp"), id }),
]);
export type CodesAction = z.infer<typeof CodesActionSchema>;

/** `?products=<text>` finds products to set up; `?pool=<id>` lists its codes. */
export async function readCodes(request: NextRequest, scope: CodeScope) {
  const url = new URL(request.url);
  const products = url.searchParams.get("products");
  if (products !== null) return searchCodeProducts(products, scope);
  const status = url.searchParams.get("status");
  return listCodes(
    url.searchParams.get("pool") ?? "",
    {
      status: status === "available" || status === "sold" || status === "void" ? status : "all",
      search: url.searchParams.get("search") ?? undefined,
      page: Number(url.searchParams.get("page")) || 1,
    },
    scope,
  );
}

type Session = Parameters<typeof auditEsim>[1];

/** Runs one action in the caller's scope and audits it; a refused one is a 400 with the reason. */
export async function runCodeAction(body: CodesAction, scope: CodeScope, request: NextRequest, session: Session, sellerName?: string) {
  const who = scope.kind === "vendor" ? ` (merchant${sellerName ? ` ${sellerName}` : ""})` : "";
  const audit = (entry: Parameters<typeof auditEsim>[2]) => auditEsim(request, session, { ...entry, summary: `${entry.summary}${who}` });
  try {
    switch (body.action) {
      case "create": {
        const pool = await createCodePool(body, scope);
        await audit({ resourceId: `esim:codes:${pool.id}`, resourceName: `Card codes: ${pool.name}`, summary: "Set up a product as card codes", after: { ...body } });
        return pool;
      }
      case "update": {
        const { id: poolId, action: _action, ...change } = body;
        const result = await updateCodePool(poolId, change, scope);
        await audit({ resourceId: `esim:codes:${poolId}`, resourceName: `Card codes: ${result.name}`, summary: "Changed a card-code product", before: result.before, after: result.after });
        return { ok: true };
      }
      case "delete": {
        const result = await deleteCodePool(body.id, scope);
        await audit({ resourceId: `esim:codes:${body.id}`, resourceName: `Card codes: ${result.name}`, summary: `Removed a card-code product and its ${result.codes} unsold codes`, before: { ...result } });
        return result;
      }
      case "import": {
        const report = await importCodes(body.id, body.text, { batch: body.batch, dryRun: body.dryRun }, scope);
        if (!body.dryRun && report.added) {
          await audit({
            resourceId: `esim:codes:${body.id}`,
            resourceName: `Card codes: ${report.name}`,
            summary: `Imported ${report.added} codes${body.batch ? ` (batch ${body.batch})` : ""}`,
            after: { added: report.added, existing: report.existing, repeated: report.repeated.length, tooLong: report.tooLong.length, batch: body.batch ?? null },
          });
          // Orders waiting for a code get theirs now.
          await runAfterResponse(async () => {
            const { processCodeJobs } = await import("@/lib/esim/codes/fulfil");
            const { settleOrderDelivery } = await import("@/lib/esim/fulfillment/delivery");
            const done = await processCodeJobs({ limit: 200 });
            for (const orderId of done.orders) await settleOrderDelivery(orderId).catch(console.error);
          });
        }
        return report;
      }
      case "reveal": {
        const result = await revealCode(body.id, scope);
        await audit({
          resourceId: `esim:code:${body.id}`,
          resourceName: `Card code ${result.hint}`,
          summary: `Showed a card code${result.orderNumber ? ` (order ${result.orderNumber})` : ""}`,
          after: { code: body.id, hint: result.hint, orderNumber: result.orderNumber || null },
        });
        return { code: result.code };
      }
      case "void": {
        const voided = await voidCodes(body.ids, body.reason, scope);
        if (voided.length) {
          await audit({ resourceId: "esim:codes", resourceName: "Card codes", summary: `Voided ${voided.length} unsold codes`, after: { reason: body.reason, codes: voided } });
        }
        return { voided: voided.length };
      }
      case "giveUp": {
        const result = await giveUpWaitingUnit(body.id, scope);
        await audit({ resourceId: `esim:code-unit:${body.id}`, resourceName: `Order ${result.orderNumber}`, summary: "Gave up on a unit waiting for a card code (refunded)", after: { ...result } });
        return result;
      }
    }
  } catch (error) {
    if (error instanceof CodeAdminError) throw new ValidationError(error.message);
    throw error;
  }
}
