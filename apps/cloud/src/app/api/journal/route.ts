import { handleDomain, ok } from "@/lib/api";
import { getStore } from "@/lib/domain";
import { ct, isLocale, type CloudI18nKey, type Locale } from "@/lib/i18n";
import { kindsOf, readJournal } from "@/lib/journal";
import { readPeriod } from "@/lib/period";
import { jsonError, requirePermission } from "@/lib/rbac-http";
import { JOURNAL_COLUMNS, toSheet } from "@/lib/report-tables";
import { writeXlsx } from "@/lib/xlsx-write";

const day = (value: string) => value.split("-").reverse().join(".");

export async function GET(request: Request) {
  const session = requirePermission(request, "audit");
  if (session instanceof Response) return session;
  const url = new URL(request.url);
  const period = readPeriod(url);
  if (!period) return jsonError("invalid_period", 400);
  const asked = url.searchParams.get("locale");
  const locale: Locale = isLocale(asked) ? asked : "hy";
  try {
    const { rows, cut } = await readJournal(session.storeId, period, locale);
    if (url.searchParams.get("format") !== "xlsx") return ok({ rows, cut });
    const kinds = kindsOf(url.searchParams.get("group"));
    const who = url.searchParams.get("who");
    const t = (key: CloudI18nKey) => ct(locale, key);
    const title = [(await getStore(session.storeId))?.name ?? "MarketPro", period.from === period.to ? day(period.from) : `${day(period.from)} – ${day(period.to)}`];
    const file = writeXlsx([toSheet(t("app.journal"), title, rows.filter((r) => kinds.includes(r.kind) && (!who || r.whoId === who)), JOURNAL_COLUMNS(t), t)]);
    return new Response(Buffer.from(file), {
      headers: {
        "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "content-disposition": `attachment; filename="MarketPro_journal_${period.from}_${period.to}.xlsx"`,
        "cache-control": "no-store",
      },
    });
  } catch (error) {
    return handleDomain(error);
  }
}
