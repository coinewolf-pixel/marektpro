import { applyStockMove, importProducts, listProducts } from "@/lib/domain";
import { handleDomain, ok, readJson } from "@/lib/api";
import { requirePermission, stripCost } from "@/lib/rbac-http";
import { parseCsv, parseXlsx } from "@/lib/csv";
import type { StockMoveType } from "@/lib/types";

export async function GET(request: Request) {
  const session = requirePermission(request, "stock");
  if (session instanceof Response) return session;
  return ok({ products: listProducts(session.storeId).map((p) => stripCost(session.role, p)) });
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
      const products = await importProducts(session.storeId, rows);
      return ok({ imported: products.length });
    }
    const body = await readJson<{
      productId: string;
      type: StockMoveType;
      qty: number;
      costPriceAmd?: number | null;
      note?: string;
    }>(request);
    const product = await applyStockMove(session.storeId, body);
    return ok({ product: stripCost(session.role, product) });
  } catch (error) {
    return handleDomain(error);
  }
}
