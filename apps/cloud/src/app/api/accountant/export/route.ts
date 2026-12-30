import { companiesOf, companySummary, readAccountant, type Company, type CompanySummary } from "@/lib/accountants";
import { handleDomain } from "@/lib/api";
import { ct, isLocale, type CloudI18nKey, type Locale } from "@/lib/i18n";
import { readPeriod } from "@/lib/period";
import { rateLimit } from "@/lib/rate-limit";
import { jsonError } from "@/lib/rbac-http";
import { COMPANY_COLUMNS, toSheet } from "@/lib/report-tables";
import { writeXlsx } from "@/lib/xlsx-write";

const day = (value: string) => value.split("-").reverse().join(".");

/** Итоги всех магазинов бухгалтера одной таблицей. */
export async function GET(request: Request) {
  const accountant = await readAccountant(request);
  if (!accountant) return jsonError("unauthorized", 401);
  const url = new URL(request.url);
  const period = readPeriod(url);
  if (!period) return jsonError("invalid_period", 400);
  const asked = url.searchParams.get("locale");
  const locale: Locale = isLocale(asked) ? asked : "hy";
  const t = (key: CloudI18nKey) => ct(locale, key);
  try {
    rateLimit(`accountant-export:${accountant.id}`, 10, 10 * 60 * 1000);
    const rows: Array<Company & CompanySummary> = [];
    // по одному: отчёты считает общая база, кассы магазинов из-за таблицы ждать не должны
    for (const company of await companiesOf(accountant)) if (!company.suspended) rows.push({ ...company, ...(await companySummary(accountant, company.storeId, period)) });
    const file = writeXlsx([toSheet(t("acc.companies"), [accountant.name, period.from === period.to ? day(period.from) : `${day(period.from)} – ${day(period.to)}`], rows, COMPANY_COLUMNS, t)]);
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
