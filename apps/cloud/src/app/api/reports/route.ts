import { hasPermission } from "@marketpro/shared";
import { branchParam, handleDomain, ok } from "@/lib/api";
import { getStore } from "@/lib/domain";
import { ct, isLocale, type CloudI18nKey, type Locale } from "@/lib/i18n";
import { addDays, dayOf, isDay, type Period } from "@/lib/period";
import { jsonError, requirePermission, scopedBranchId } from "@/lib/rbac-http";
import { BALANCE_COLUMNS, CASHIER_COLUMNS, PURCHASE_COLUMNS, SUPPLIER_COLUMNS, dayColumns, goodsColumns, goodsLines, stockColumns, summarySheet, toSheet } from "@/lib/report-tables";
import { hideCosts, hideStockCosts, purchasesReport, salesReport, stockReport } from "@/lib/reports";
import { listSuppliers } from "@/lib/suppliers";
import { unitLabel } from "@/lib/units";
import { writeXlsx } from "@/lib/xlsx-write";

/** Больше года за раз не считаем: такой отчёт не прочитать, а базу он нагрузит у всех магазинов. */
const MAX_DAYS = 366;

function readPeriod(url: URL): Period | null {
  const from = url.searchParams.get("from");
  const to = url.searchParams.get("to");
  return isDay(from) && isDay(to) && from <= to && addDays(from, MAX_DAYS) > to ? { from, to } : null;
}

const day = (value: string) => value.split("-").reverse().join(".");

export async function GET(request: Request) {
  const session = requirePermission(request, "reports");
  if (session instanceof Response) return session;
  const url = new URL(request.url);
  const period = readPeriod(url);
  if (!period) return jsonError("invalid_period", 400);
  const canCost = hasPermission(session.role, "cost_view");
  const branchId = scopedBranchId(session, branchParam(request));
  const asked = url.searchParams.get("locale");
  const locale: Locale = isLocale(asked) ? asked : "hy";
  try {
    const sales = async () => {
      const report = await salesReport(session.storeId, period, branchId, locale);
      return canCost ? report : hideCosts(report);
    };
    const stock = async () => {
      const rows = await stockReport(session.storeId, period, branchId);
      return canCost ? rows : hideStockCosts(rows);
    };
    if (url.searchParams.get("format") !== "xlsx") {
      switch (url.searchParams.get("view")) {
        case "stock":
          return ok({ rows: await stock() });
        case "purchases":
          // суммы закупок видит только тот, кому открыта закупочная цена
          return canCost ? ok(await purchasesReport(session.storeId, period, branchId)) : jsonError("forbidden", 403);
        default:
          return ok(await sales());
      }
    }
    const t = (key: CloudI18nKey) => ct(locale, key);
    const unit = (value: string) => unitLabel(value, t);
    const [report, rows, purchases, store] = await Promise.all([sales(), stock(), canCost ? purchasesReport(session.storeId, period, branchId) : null, getStore(session.storeId)]);
    const balances = canCost ? await listSuppliers(session.storeId) : [];
    const title = [store?.name ?? "MarketPro", period.from === period.to ? day(period.from) : `${day(period.from)} – ${day(period.to)}`];
    const noName = t("delivery.noSupplier");
    const file = writeXlsx([
      summarySheet(t("rep.tabSummary"), title, report.totals, rows, canCost, t),
      toSheet(t("rep.tabDays"), title, report.days, dayColumns(report.days), t),
      toSheet(t("rep.tabGoods"), title, goodsLines(report.goods, "product", locale, unit), goodsColumns("product", canCost), t),
      toSheet(t("rep.adg"), title, goodsLines(report.goods, "adg", locale, unit), goodsColumns("adg", canCost), t),
      toSheet(t("rep.dep"), title, goodsLines(report.goods, "dep", locale, unit), goodsColumns("dep", canCost), t),
      toSheet(t("rep.tabCashiers"), title, report.cashiers, CASHIER_COLUMNS, t),
      toSheet(t("rep.tabStock"), title, rows, stockColumns(canCost, locale, unit, rows), t),
      ...(purchases
        ? [toSheet(t("rep.tabSuppliers"), title, purchases.suppliers, SUPPLIER_COLUMNS(noName), t), toSheet(t("rep.tabInvoices"), title, purchases.deliveries, PURCHASE_COLUMNS(noName), t)]
        : []),
      // долг всегда на сегодня и по всему магазину, а не за период
      ...(balances.length > 0 ? [toSheet(t("sup.sheet"), [title[0]!, day(dayOf(Date.now()))], balances, BALANCE_COLUMNS, t)] : []),
    ]);
    return new Response(Buffer.from(file), {
      headers: {
        "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "content-disposition": `attachment; filename="MarketPro_${period.from}_${period.to}.xlsx"`,
        "cache-control": "no-store",
      },
    });
  } catch (error) {
    return handleDomain(error);
  }
}
