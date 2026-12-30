import { handleDomain, ok } from "@/lib/api";
import { getStore } from "@/lib/domain";
import { ct, isLocale, type CloudI18nKey, type Locale } from "@/lib/i18n";
import { isDay } from "@/lib/period";
import { jsonError, requirePermission } from "@/lib/rbac-http";
import { statementColumns, toSheet } from "@/lib/report-tables";
import { supplierStatement } from "@/lib/suppliers";
import { writeXlsx } from "@/lib/xlsx-write";

const day = (value: string) => value.split("-").reverse().join(".");

/** Сверка с поставщиком за период: на экран или файлом Excel. */
export async function GET(request: Request) {
  const session = requirePermission(request, "cost_view");
  if (session instanceof Response) return session;
  const params = new URL(request.url).searchParams;
  const [from, to] = [params.get("from"), params.get("to")];
  if (!isDay(from) || !isDay(to) || from > to) return jsonError("invalid_period", 400);
  try {
    const statement = await supplierStatement(session.storeId, params.get("key") ?? "", { from, to });
    if (params.get("format") !== "xlsx") return ok(statement);
    const asked = params.get("locale");
    const locale: Locale = isLocale(asked) ? asked : "hy";
    const t = (key: CloudI18nKey) => ct(locale, key);
    const { supplier } = statement;
    const title = [
      t("sup.statement"),
      [(await getStore(session.storeId))?.name, `${supplier.name}${supplier.tin ? `, ${t("sup.tin")} ${supplier.tin}` : ""}`].filter(Boolean).join(" — "),
      `${day(from)} – ${day(to)}`,
    ];
    const sheet = toSheet(t("sup.statement"), title, statement.lines, statementColumns(t), t);
    const blank = (label: string, value: number) => sheet.columns.map((_, i) => (i === 0 ? label : i === sheet.columns.length - 1 ? value : null));
    sheet.rows = [blank(t("sup.opening"), statement.openingAmd), ...sheet.rows];
    sheet.total = blank(t("sup.closing"), statement.closingAmd);
    return new Response(Buffer.from(writeXlsx([sheet])), {
      headers: {
        "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "content-disposition": `attachment; filename="MarketPro_supplier_${from}_${to}.xlsx"`,
        "cache-control": "no-store",
      },
    });
  } catch (error) {
    return handleDomain(error);
  }
}
