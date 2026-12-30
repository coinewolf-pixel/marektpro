import { hasPermission } from "@marketpro/shared";
import { handleDomain, ok } from "@/lib/api";
import { getCount, getStore, type CountedRow } from "@/lib/domain";
import { formatDateTime } from "@/lib/format";
import { ct, isLocale, type CloudI18nKey, type Locale } from "@/lib/i18n";
import { requirePermission } from "@/lib/rbac-http";
import { toSheet, type Column } from "@/lib/report-tables";
import { unitLabel } from "@/lib/units";
import { writeXlsx } from "@/lib/xlsx-write";

interface Context {
  params: Promise<{ id: string }>;
}

export async function GET(request: Request, context: Context) {
  const session = requirePermission(request, "stock");
  if (session instanceof Response) return session;
  const canCost = hasPermission(session.role, "cost_view");
  try {
    const { count, branch, rows } = await getCount(session.storeId, (await context.params).id);
    const url = new URL(request.url);
    if (url.searchParams.get("format") !== "xlsx") {
      return ok({ rows: canCost ? rows : rows.map((row) => ({ ...row, costPriceAmd: null, differenceAmd: null })) });
    }
    const asked = url.searchParams.get("locale");
    const locale: Locale = isLocale(asked) ? asked : "hy";
    const t = (key: CloudI18nKey) => ct(locale, key);
    const columns: Column<CountedRow>[] = [
      { label: "rep.product", kind: "text", value: (r) => (locale === "hy" ? r.nameHy : r.nameRu) || r.nameHy, width: 38 },
      { label: "count.sku", kind: "text", value: (r) => r.sku },
      { label: "rep.unit", kind: "text", value: (r) => unitLabel(r.unit, t), width: 9 },
      { label: "count.book", kind: "qty", value: (r) => r.beforeQty },
      { label: "count.fact", kind: "qty", value: (r) => r.qty },
      { label: "count.difference", kind: "qty", value: (r) => r.difference },
      ...(canCost
        ? ([
            { label: "products.cost", kind: "money", value: (r) => r.costPriceAmd },
            { label: "count.differenceSum", kind: "money", value: (r) => r.differenceAmd, sum: true },
          ] as Column<CountedRow>[])
        : []),
    ];
    const store = await getStore(session.storeId);
    const title = [`${t("count.title")} № ${count.number}`, [store?.name, branch].filter(Boolean).join(" · "), `${formatDateTime(count.createdAt)}${count.author ? ` · ${count.author}` : ""}`];
    return new Response(Buffer.from(writeXlsx([toSheet(t("count.title"), title, rows, columns, t)])), {
      headers: {
        "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "content-disposition": `attachment; filename="MarketPro_count_${count.number}.xlsx"`,
        "cache-control": "no-store",
      },
    });
  } catch (error) {
    return handleDomain(error);
  }
}
