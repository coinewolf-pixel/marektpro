import { handleDomain, ok, readJson } from "@/lib/api";
import { getStore } from "@/lib/domain";
import { ct, isLocale, type CloudI18nKey, type Locale } from "@/lib/i18n";
import { addExpense, cancelExpense, decideLines, listExpenses, moneyReport, openLines, type Decision, type ExpenseInput } from "@/lib/money";
import { addDays, isDay, type Period } from "@/lib/period";
import { jsonError, requirePermission } from "@/lib/rbac-http";
import { EXPENSE_COLUMNS, moneySheet, toSheet } from "@/lib/report-tables";
import { writeXlsx } from "@/lib/xlsx-write";

const MAX_DAYS = 366;
const day = (value: string) => value.split("-").reverse().join(".");

export async function GET(request: Request) {
  const session = requirePermission(request, "payables");
  if (session instanceof Response) return session;
  const params = new URL(request.url).searchParams;
  try {
    if (params.get("view") === "open") return ok(await openLines(session.storeId));
    const [from, to] = [params.get("from"), params.get("to")];
    if (!isDay(from) || !isDay(to) || from > to || addDays(from, MAX_DAYS) <= to) return jsonError("invalid_period", 400);
    const period: Period = { from, to };
    const [report, expenses] = await Promise.all([moneyReport(session.storeId, period), listExpenses(session.storeId, period)]);
    if (params.get("format") !== "xlsx") return ok({ report, expenses });
    const asked = params.get("locale");
    const locale: Locale = isLocale(asked) ? asked : "hy";
    const t = (key: CloudI18nKey) => ct(locale, key);
    const store = await getStore(session.storeId);
    const title = [store?.name ?? "MarketPro", from === to ? day(from) : `${day(from)} – ${day(to)}`];
    const file = writeXlsx([moneySheet(t("mon.tabResult"), title, report, t), toSheet(t("mon.tabExpenses"), title, expenses, EXPENSE_COLUMNS(t), t)]);
    return new Response(Buffer.from(file), {
      headers: {
        "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "content-disposition": `attachment; filename="MarketPro_money_${from}_${to}.xlsx"`,
        "cache-control": "no-store",
      },
    });
  } catch (error) {
    return handleDomain(error);
  }
}

type Body = ({ action: "add" } & ExpenseInput) | { action: "cancel"; id: string } | { action: "decide"; decisions: Array<Decision & { key: string }> };

export async function POST(request: Request) {
  const session = requirePermission(request, "payables");
  if (session instanceof Response) return session;
  try {
    const body = await readJson<Body>(request);
    switch (body.action) {
      case "add":
        return ok({ expense: await addExpense(session.storeId, body, session.name) });
      case "cancel":
        return ok({ expense: await cancelExpense(session.storeId, String(body.id ?? "")) });
      case "decide":
        return ok({ done: await decideLines(session.storeId, body.decisions, session.name) });
      default:
        return jsonError("invalid_action", 400);
    }
  } catch (error) {
    return handleDomain(error);
  }
}
