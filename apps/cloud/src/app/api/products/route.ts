import { hasPermission } from "@marketpro/shared";
import { addReadyGoods, deleteProduct, listProducts, listStoreBranches, setBranchPrice, upsertProduct } from "@/lib/domain";
import { branchParam, handleDomain, ok, readJson } from "@/lib/api";
import { requirePermission, requireSession, stripCost } from "@/lib/rbac-http";
import { withProductsStamp } from "@/lib/products-stamp";
import type { Product } from "@/lib/types";

export async function GET(request: Request) {
  const session = requireSession(request);
  if (session instanceof Response) return session;
  if (!hasPermission(session.role, "pos") && !hasPermission(session.role, "stock")) {
    return new Response(JSON.stringify({ error: "forbidden" }), { status: 403 });
  }
  const branchId = branchParam(request);
  return withProductsStamp(request, session.storeId, `products:${session.role}:${branchId ?? ""}`, async () => ({
    products: (await listProducts(session.storeId, branchId)).map((p) => stripCost(session.role, p)),
    branches: await listStoreBranches(session.storeId),
  }));
}

export async function POST(request: Request) {
  const session = requirePermission(request, "stock");
  if (session instanceof Response) return session;
  try {
    const body = await readJson<
      Partial<Product> & {
        sku: string;
        nameHy: string;
        nameRu: string;
        adgCode: string;
        branchId?: string;
        branchPriceAmd?: number | null;
        action?: string;
        productId?: string;
        goods?: unknown;
      }
    >(request);
    if (body.action === "branchPrice" && body.productId && body.branchId) {
      const product = await setBranchPrice(session.storeId, body.branchId, body.productId, body.branchPriceAmd ?? null);
      return ok({ product: stripCost(session.role, product) });
    }
    if (body.action === "ready") {
      const products = await addReadyGoods(session.storeId, body.goods, body.branchId);
      return ok({ products: products.map((p) => stripCost(session.role, p)) });
    }
    if (!hasPermission(session.role, "cost_view")) delete body.costPriceAmd;
    const product = await upsertProduct(session.storeId, body, body.branchId);
    return ok({ product: stripCost(session.role, product) });
  } catch (error) {
    return handleDomain(error);
  }
}

export async function DELETE(request: Request) {
  const session = requirePermission(request, "stock");
  if (session instanceof Response) return session;
  try {
    const url = new URL(request.url);
    const id = url.searchParams.get("id");
    if (!id) return new Response(JSON.stringify({ error: "id_required" }), { status: 400 });
    await deleteProduct(session.storeId, id);
    return ok({ ok: true });
  } catch (error) {
    return handleDomain(error);
  }
}
