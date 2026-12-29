import { adminFromRequest } from "@/lib/admin";
import { handleDomain, ok } from "@/lib/api";
import { importProducts } from "@/lib/domain";
import { importProblems, parseProductFile, productTemplateCsv, readLineCodes } from "@/lib/product-import";
import { jsonError } from "@/lib/rbac-http";

export async function GET(request: Request) {
  if (!(await adminFromRequest(request))) return jsonError("forbidden", 403);
  return new Response(productTemplateCsv(), {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": 'attachment; filename="marketpro-shop-goods.csv"',
    },
  });
}

/** Товары с ценами сразу в один магазин. Файл с ошибкой не загружается наполовину. */
export async function POST(request: Request) {
  if (!(await adminFromRequest(request))) return jsonError("forbidden", 403);
  try {
    const form = await request.formData();
    const file = form.get("file");
    if (!(file instanceof File)) return jsonError("file_required", 400);
    const { rows, errors } = parseProductFile(file.name, Buffer.from(await file.arrayBuffer()), readLineCodes(form.get("codes")));
    if (errors.length > 0) return ok({ created: 0, updated: 0, ...importProblems(errors) });
    if (rows.length === 0) return jsonError("empty_file", 400);
    const { created, updated } = await importProducts(String(form.get("storeId") ?? ""), rows, String(form.get("branchId") ?? "") || null);
    return ok({ created, updated, errors: [], errorCount: 0 });
  } catch (error) {
    return handleDomain(error);
  }
}
