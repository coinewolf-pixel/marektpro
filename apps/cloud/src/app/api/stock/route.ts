import { applyStockMove, importProducts, listProducts, listStoreBranches, transferStock } from "@/lib/domain";
import { branchParam, handleDomain, ok, readJson } from "@/lib/api";
import { requirePermission, stripCost } from "@/lib/rbac-http";
import { parseCsv, parseXlsx } from "@/lib/csv";
import type { StockMoveType } from "@/lib/types";

export async function GET(request: Request) {
  const session = requirePermission(request, "stock");
  if (session instanceof Response) return session;
  const branchId = branchParam(request);
  return ok({
    products: (await listProducts(session.storeId, branchId)).map((p) => stripCost(session.role, p)),
    branches: await listStoreBranches(session.storeId),
  });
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
      const rows = file.name.toLowerCase().endsWith(".xlsx") ? parseXlsx(buf) : parseCsv(buf.toString("utf8"));
      const products = await importProducts(session.storeId, rows, String(form.get("branchId") || "") || null);
      return ok({ imported: products.length });
    }
    const body = await readJson<{
      productId: string;
      type: StockMoveType | "transfer";
      qty: number;
      costPriceAmd?: number | null;
      note?: string;
      branchId?: string;
      fromBranchId?: string;
      toBranchId?: string;
    }>(request);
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
    const product = await applyStockMove(session.storeId, { ...body, type: body.type as StockMoveType });
    return ok({ product: stripCost(session.role, product) });
  } catch (error) {
    return handleDomain(error);
  }
}
