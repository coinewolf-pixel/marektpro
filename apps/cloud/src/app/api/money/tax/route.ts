import { handleDomain, ok, readJson } from "@/lib/api";
import { getStore } from "@/lib/domain";
import { ct, isLocale, type CloudI18nKey, type Locale } from "@/lib/i18n";
import { dayOf, isQuarter, quarterOf } from "@/lib/period";
import { jsonError, requirePermission } from "@/lib/rbac-http";
import { TAX_PURCHASE_COLUMNS, taxSheet, toSheet } from "@/lib/report-tables";
import { leftBefore, quarterTax, saveTaxQuarter, setTaxRegime, type TaxQuarterInput } from "@/lib/tax-quarter";
import { writeXlsx } from "@/lib/xlsx-write";

export async function GET(request: Request) {
  const session = requirePermission(request, "payables");
  if (session instanceof Response) return session;
  const params = new URL(request.url).searchParams;
  const quarter = params.get("quarter");
  if (!isQuarter(quarter) || quarter > quarterOf(dayOf(Date.now()))) return jsonError("invalid_period", 400);
  try {
    const store = await getStore(session.storeId);
    const regime = store?.taxRegime ?? "turnover";
    if (regime !== "turnover" && params.get("format") === "xlsx") return jsonError("invalid_action", 400);
    if (regime !== "turnover") return ok({ regime, report: null, leftBeforeAmd: 0, makeLeftBeforeAmd: 0 });
    const report = await quarterTax(session.storeId, quarter);
    if (params.get("format") !== "xlsx") {
      const left = await leftBefore(session.storeId, quarter);
      return ok({ regime, report, leftBeforeAmd: left.trade, makeLeftBeforeAmd: left.make });
    }
    const asked = params.get("locale");
    const locale: Locale = isLocale(asked) ? asked : "hy";
    const t = (key: CloudI18nKey) => ct(locale, key);
    const title = [store?.name ?? "MarketPro", `${t("tq.title")}, ${quarter.slice(5)}/${quarter.slice(0, 4)}`];
    const file = writeXlsx([taxSheet(t("tq.title"), title, report, t), toSheet(t("tq.purchasesTitle"), title, report.purchases, TAX_PURCHASE_COLUMNS(t), t)]);
    return new Response(Buffer.from(file), {
      headers: {
        "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "content-disposition": `attachment; filename="MarketPro_tax_${quarter}.xlsx"`,
        "cache-control": "no-store",
      },
    });
  } catch (error) {
    return handleDomain(error);
  }
}

type Body = ({ action: "save" } & TaxQuarterInput) | { action: "regime"; regime: string };

export async function POST(request: Request) {
  const session = requirePermission(request, "payables");
  if (session instanceof Response) return session;
  try {
    const body = await readJson<Body>(request);
    if (body.action === "save") await saveTaxQuarter(session.storeId, body, session.name);
    else if (body.action === "regime") await setTaxRegime(session.storeId, body.regime);
    else return jsonError("invalid_action", 400);
    return ok({ saved: true });
  } catch (error) {
    return handleDomain(error);
  }
}
