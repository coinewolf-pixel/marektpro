import { adminFromRequest } from "@/lib/admin";
import { handleDomain, ok } from "@/lib/api";
import { importProducts, listProducts } from "@/lib/domain";
import { importProblems, productTemplateCsv, readLineCodes } from "@/lib/product-import";
import { readGoodsFile } from "@/lib/import-lookup";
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
    const storeId = String(form.get("storeId") ?? "");
    const read = await readGoodsFile(file.name, Buffer.from(await file.arrayBuffer()), readLineCodes(form.get("codes")), await listProducts(storeId));
    if (read.searching > 0) return ok({ created: 0, updated: 0, searching: read.searching, errors: [], errorCount: 0 });
    const { rows, errors, unknown, later } = read;
    if (errors.length > 0) return ok({ created: 0, updated: 0, ...importProblems(errors) });
    if (rows.length === 0 && unknown.length + later.length === 0) return jsonError("empty_file", 400);
    const { created, updated } = await importProducts(storeId, rows, String(form.get("branchId") ?? "") || null);
    return ok({ created, updated, unknown, later, errors: [], errorCount: 0 });
  } catch (error) {
    return handleDomain(error);
  }
}
