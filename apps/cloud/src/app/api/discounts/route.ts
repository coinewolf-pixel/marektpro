import type { DiscountRule } from "@marketpro/shared";
import { handleDomain, ok, readJson } from "@/lib/api";
import { debtHistory } from "@/lib/customer-debts";
import { deleteCustomer, deleteRule, discountsPage, saveCustomer, saveDiscountSettings, saveRule } from "@/lib/discounts";
import { jsonError, requirePermission } from "@/lib/rbac-http";

export async function GET(request: Request) {
  const session = requirePermission(request, "discounts");
  if (session instanceof Response) return session;
  const debtor = new URL(request.url).searchParams.get("debtor");
  if (debtor) return ok({ rows: await debtHistory(session.storeId, debtor) });
  return ok(await discountsPage(session.storeId));
}

type Body =
  | { action: "rule"; rule: Partial<DiscountRule> }
  | { action: "deleteRule" | "deleteCustomer"; id: string }
  | { action: "customer"; customer: { id?: string; name?: string; phone?: string; code?: string; note?: string; pct?: number; wholesale?: boolean; creditLimitAmd?: number } }
  | { action: "settings"; cashierMax?: number; newCardPct?: number };

export async function POST(request: Request) {
  const session = requirePermission(request, "discounts");
  if (session instanceof Response) return session;
  const { storeId } = session;
  try {
    const body = await readJson<Body>(request);
    switch (body.action) {
      case "rule":
        await saveRule(storeId, body.rule ?? {});
        break;
      case "deleteRule":
        await deleteRule(storeId, String(body.id));
        break;
      case "customer":
        await saveCustomer(storeId, body.customer ?? {});
        break;
      case "deleteCustomer":
        await deleteCustomer(storeId, String(body.id));
        break;
      case "settings":
        await saveDiscountSettings(storeId, body);
        break;
      default:
        return jsonError("invalid_action", 400);
    }
    return ok(await discountsPage(storeId));
  } catch (error) {
    return handleDomain(error);
  }
}
