import { adminFromRequest, adminOwnerId, adminUnlinkTerminal, adminUpdateStore, listAdminStores, listTariffPlans } from "@/lib/admin";
import { handleDomain, ok, readJson } from "@/lib/api";
import { passwordLink } from "@/lib/password-reset";
import { yearOffer } from "@/lib/offer-store";
import { refundYear } from "@/lib/domain";
import { DomainError } from "@/lib/domain-error";
import { adminDeleteStore } from "@/lib/store-delete";
import { jsonError } from "@/lib/rbac-http";

export async function GET(request: Request) {
  if (!(await adminFromRequest(request))) return jsonError("forbidden", 403);
  return ok({ stores: await listAdminStores(), plans: await listTariffPlans(), offer: await yearOffer() });
}

/** null возвращает лимит тарифа. */
function limit(value: number | null | undefined): number | null {
  if (value == null) return null;
  if (!Number.isInteger(value) || value < 1 || value > 1000) throw new DomainError("invalid_limit");
  return value;
}

export async function POST(request: Request) {
  if (!(await adminFromRequest(request))) return jsonError("forbidden", 403);
  try {
    const body = await readJson<{
      action?: "suspend" | "activate" | "limits" | "unlink" | "passwordLink" | "delete" | "refundYear";
      storeId?: string;
      terminalId?: string;
      maxBranches?: number | null;
      maxTerminals?: number | null;
      /** Название магазина, набранное вручную: без него удаления нет. */
      name?: string;
      /** Сумма возврата, которую человек видел на экране. */
      refundAmd?: number;
    }>(request);
    const storeId = body.storeId ?? "";
    if (body.action === "suspend" || body.action === "activate") {
      await adminUpdateStore(storeId, { status: body.action === "suspend" ? "suspended" : "active" });
    } else if (body.action === "limits") {
      await adminUpdateStore(storeId, { maxBranches: limit(body.maxBranches), maxTerminals: limit(body.maxTerminals) });
    } else if (body.action === "unlink") {
      await adminUnlinkTerminal(storeId, body.terminalId ?? "");
    } else if (body.action === "delete") {
      await adminDeleteStore(storeId, body.name ?? "");
    } else if (body.action === "refundYear") {
      await refundYear(storeId, Number(body.refundAmd));
    } else if (body.action === "passwordLink") {
      return ok(await passwordLink(await adminOwnerId(storeId)));
    } else {
      return jsonError("unknown_action", 400);
    }
    return ok({ ok: true });
  } catch (error) {
    return handleDomain(error);
  }
}
