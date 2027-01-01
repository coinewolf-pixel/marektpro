import { hasPermission } from "@marketpro/shared";
import { branchParam, handleDomain, ok, readJson } from "@/lib/api";
import { getStore } from "@/lib/domain";
import { excelAnswer } from "@/lib/excel-answer";
import { addBatch, closeBatch, listExpiring, writeOffBatch } from "@/lib/expiry";
import { EXPIRY_DAYS } from "@/lib/expiry-days";
import { ct, isLocale, type CloudI18nKey, type Locale } from "@/lib/i18n";
import { dayOf } from "@/lib/period";
import { jsonError, requirePermission, scopedBranchId } from "@/lib/rbac-http";
import { EXPIRY_COLUMNS, toSheet } from "@/lib/report-tables";

export async function GET(request: Request) {
  const session = requirePermission(request, "stock");
  if (session instanceof Response) return session;
  const url = new URL(request.url);
  const asked = Number(url.searchParams.get("days"));
  const days = EXPIRY_DAYS.find((n) => n === asked) ?? 30;
  const canCost = hasPermission(session.role, "cost_view");
  try {
    const found = await listExpiring(session.storeId, days, scopedBranchId(session, branchParam(request)));
    const rows = canCost ? found : found.map((row) => ({ ...row, costAmd: null }));
    if (url.searchParams.get("format") !== "xlsx") return ok({ rows });
    const wanted = url.searchParams.get("locale");
    const locale: Locale = isLocale(wanted) ? wanted : "hy";
    const t = (key: CloudI18nKey) => ct(locale, key);
    const today = dayOf(Date.now());
    return excelAnswer(`MarketPro_expiry_${today}`, [
      toSheet(t("exp.title"), [(await getStore(session.storeId))?.name ?? "MarketPro", today.split("-").reverse().join(".")], rows, EXPIRY_COLUMNS(t, locale, canCost), t),
    ]);
  } catch (error) {
    return handleDomain(error);
  }
}

export async function POST(request: Request) {
  const session = requirePermission(request, "stock");
  if (session instanceof Response) return session;
  try {
    const body = await readJson<{ action?: string; id?: string; productId?: string; expiresOn?: string; qty?: number; branchId?: string; locale?: string }>(request);
    const branchId = scopedBranchId(session, body.branchId);
    if (body.action === "add") await addBatch(session.storeId, { ...body, branchId });
    else if (body.action === "close") await closeBatch(session.storeId, String(body.id ?? ""), branchId);
    else if (body.action === "writeoff") {
      const note = ct(isLocale(body.locale) ? body.locale : "hy", "exp.note");
      await writeOffBatch(session.storeId, { id: String(body.id ?? ""), qty: Number(body.qty), note, author: session.name, branchId });
    } else return jsonError("invalid_action", 400);
    return ok({ ok: true });
  } catch (error) {
    return handleDomain(error);
  }
}
