import { ORDER_DAYS, hasPermission } from "@marketpro/shared";
import { branchParam, handleDomain, ok } from "@/lib/api";
import { getStore } from "@/lib/domain";
import { excelAnswer } from "@/lib/excel-answer";
import { ct, isLocale, type CloudI18nKey, type Locale } from "@/lib/i18n";
import { orderList } from "@/lib/order-list";
import { dayOf } from "@/lib/period";
import { requirePermission, scopedBranchId } from "@/lib/rbac-http";
import { ORDER_COLUMNS, toSheet } from "@/lib/report-tables";

export async function GET(request: Request) {
  const session = requirePermission(request, "stock");
  if (session instanceof Response) return session;
  const url = new URL(request.url);
  const asked = Number(url.searchParams.get("days"));
  const days = ORDER_DAYS.find((n) => n === asked) ?? 7;
  const canCost = hasPermission(session.role, "cost_view");
  try {
    const found = await orderList(session.storeId, days, scopedBranchId(session, branchParam(request)));
    const groups = canCost ? found : found.map((group) => ({ ...group, phone: "", rows: group.rows.map((row) => ({ ...row, costPriceAmd: null, sumAmd: null })) }));
    if (url.searchParams.get("format") !== "xlsx") return ok({ groups });
    const wanted = url.searchParams.get("locale");
    const locale: Locale = isLocale(wanted) ? wanted : "hy";
    const t = (key: CloudI18nKey) => ct(locale, key);
    const today = dayOf(Date.now());
    const title = [(await getStore(session.storeId))?.name ?? "MarketPro", `${t("ord.for").replace("{n}", String(days))} · ${today.split("-").reverse().join(".")}`];
    const rows = groups.flatMap((group) => group.rows.map((row) => ({ ...row, supplier: group.supplier || t("delivery.noSupplier") })));
    return excelAnswer(`MarketPro_order_${today}`, [toSheet(t("ord.title"), title, rows, ORDER_COLUMNS(t, locale, canCost), t)]);
  } catch (error) {
    return handleDomain(error);
  }
}
