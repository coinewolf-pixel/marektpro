import { applyStockBatch, applyStockMove, importProducts, listProducts, listStoreBranches, transferStock } from "@/lib/domain";
import { branchParam, handleDomain, ok, readJson } from "@/lib/api";
import { cleanDelivery, hasPermission } from "@marketpro/shared";
import { requirePermission, scopedBranchId, stripCost } from "@/lib/rbac-http";
import { importProblems, readLineCodes } from "@/lib/product-import";
import { readGoodsFile } from "@/lib/import-lookup";
import { withProductsStamp } from "@/lib/products-stamp";
import type { StockBatchLine } from "@/lib/domain";
import type { PaymentInput } from "@/lib/suppliers";
import type { StockMoveType } from "@/lib/types";

export async function GET(request: Request) {
  const session = requirePermission(request, "stock");
  if (session instanceof Response) return session;
  const branchId = branchParam(request);
  return withProductsStamp(request, session.storeId, `stock:${session.role}:${branchId ?? ""}`, async () => ({
    products: (await listProducts(session.storeId, branchId)).map((p) => stripCost(session.role, p)),
    branches: await listStoreBranches(session.storeId),
  }));
}

export async function POST(request: Request) {
  const session = requirePermission(request, "stock");
  if (session instanceof Response) return session;
  try {
    const contentType = request.headers.get("content-type") ?? "";
    if (contentType.includes("multipart/form-data")) {
      const form = await request.formData();
      const file = form.get("file");
      if (!(file instanceof File)) {
        return new Response(JSON.stringify({ error: "file_required" }), { status: 400 });
      }
      const buf = Buffer.from(await file.arrayBuffer());
      const read = await readGoodsFile(file.name, buf, readLineCodes(form.get("codes")), await listProducts(session.storeId));
      // каталоги ещё отвечают: экран пришлёт этот же файл снова
      if (read.searching > 0) return ok({ imported: 0, searching: read.searching, errors: [], errorCount: 0 });
      const { rows, errors, unknown, later } = read;
      // файл с ошибками не импортируется наполовину: сначала владелец исправляет строки по списку
      if (errors.length > 0) return ok({ imported: 0, ...importProblems(errors) });
      const { created, updated } = await importProducts(session.storeId, rows, String(form.get("branchId") || "") || null);
      return ok({ imported: created + updated, created, updated, unknown, later, errors: [], errorCount: 0 });
    }
    const body = await readJson<{
      batchId?: string;
      lines?: StockBatchLine[];
      delivery?: unknown;
      paid?: PaymentInput;
      productId: string;
      type: StockMoveType | "transfer";
      qty: number;
      costPriceAmd?: number | null;
      note?: string;
      branchId?: string;
      fromBranchId?: string;
      toBranchId?: string;
    }>(request);
    const canCost = hasPermission(session.role, "cost_view");
    if (body.lines) {
      const products = await applyStockBatch(session.storeId, {
        ...body,
        delivery: cleanDelivery(body.delivery),
        paid: body.paid && hasPermission(session.role, "payables") ? body.paid : undefined,
        author: session.name,
        branchId: scopedBranchId(session, body.branchId),
        lines: canCost ? body.lines : body.lines.map(({ costPriceAmd: _hidden, ...line }) => line),
      });
      return ok({ products: products.map((p) => stripCost(session.role, p)) });
    }
    if (body.type === "transfer") {
      const result = await transferStock(session.storeId, {
        productId: body.productId,
        fromBranchId: body.fromBranchId ?? "",
        toBranchId: body.toBranchId ?? "",
        qty: body.qty,
        note: body.note,
      });
      return ok({ product: stripCost(session.role, result.product), fromQty: result.fromQty, toQty: result.toQty });
    }
    const product = await applyStockMove(session.storeId, {
      ...body,
      branchId: scopedBranchId(session, body.branchId),
      costPriceAmd: canCost ? body.costPriceAmd : undefined,
      type: body.type as StockMoveType,
    });
    return ok({ product: stripCost(session.role, product) });
  } catch (error) {
    return handleDomain(error);
  }
}
