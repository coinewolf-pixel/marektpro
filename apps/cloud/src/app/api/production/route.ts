import { hasPermission } from "@marketpro/shared";
import { branchParam, handleDomain, ok, readJson } from "@/lib/api";
import { addDays, dayOf } from "@/lib/period";
import { deleteRecipe, listProduction, listRecipes, makerOf, produce, saveLabel, saveRecipe, type ProduceInput, type RecipeInput } from "@/lib/production";
import { jsonError, requirePermission, scopedBranchId } from "@/lib/rbac-http";

/** Закупочные цены и себестоимость видит не каждый, кто работает со складом. */
export async function GET(request: Request) {
  const session = requirePermission(request, "stock");
  if (session instanceof Response) return session;
  const url = new URL(request.url);
  const branchId = scopedBranchId(session, branchParam(request));
  const canCost = hasPermission(session.role, "cost_view");
  try {
    if (url.searchParams.get("list")) {
      const rows = await listProduction(session.storeId, branchId);
      return ok({ documents: canCost ? rows : rows.map((row) => ({ ...row, totalAmd: null })) });
    }
    const day = addDays(dayOf(Date.now()), url.searchParams.get("day") === "tomorrow" ? 1 : 0);
    const recipes = await listRecipes(session.storeId, branchId, day);
    const maker = await makerOf(session.storeId, branchId);
    return ok({ maker, recipes: canCost ? recipes : recipes.map((r) => ({ ...r, unitCostAmd: null, lines: r.lines.map((line) => ({ ...line, costPriceAmd: null })) })) });
  } catch (error) {
    return handleDomain(error);
  }
}

type Body = ({ action: "recipe" } & RecipeInput) | { action: "deleteRecipe"; id?: string } | { action: "label"; id?: string; label?: Record<string, unknown> } | ({ action: "produce" } & ProduceInput);

export async function POST(request: Request) {
  const session = requirePermission(request, "stock");
  if (session instanceof Response) return session;
  try {
    const body = await readJson<Body>(request);
    if (body.action === "recipe") await saveRecipe(session.storeId, body);
    else if (body.action === "deleteRecipe") await deleteRecipe(session.storeId, String(body.id ?? ""));
    else if (body.action === "label") await saveLabel(session.storeId, String(body.id ?? ""), body.label ?? {});
    else if (body.action === "produce") {
      const doc = await produce(session.storeId, { ...body, branchId: scopedBranchId(session, body.branchId), author: session.name });
      return ok({ id: doc.id, number: doc.number });
    } else return jsonError("invalid_action", 400);
    return ok({ ok: true });
  } catch (error) {
    return handleDomain(error);
  }
}
